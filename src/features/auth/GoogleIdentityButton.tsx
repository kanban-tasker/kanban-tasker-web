import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Stack } from '@mui/material';
import googleMark from './g-logo.png';
import { env } from '../../config/env';
import { KanbanApiError, type GoogleChallenge } from '../../services/kanbanApi';

type GoogleCredentialResponse = { credential?: string };
type GoogleAccountsId = {
  initialize(config: {
    button_auto_select: boolean;
    callback: (response: GoogleCredentialResponse) => void;
    client_id: string;
    nonce: string;
    use_fedcm_for_button: boolean;
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
};

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleAccountsId } };
  }
}

type Props = {
  disabled: boolean;
  getChallenge: () => Promise<GoogleChallenge>;
  loginPage?: boolean;
  onAttempt: () => void;
  onCredential: (challengeHandle: string, idToken: string) => Promise<void>;
  onError: (error: unknown) => void;
  ready?: boolean;
};

// GIS suppresses account-personalized labels only for its 32px medium button.
// Present that official control as the same 40px action used by the other
// providers. The mount clips a small provider overscan so the cross-origin
// iframe's square transport canvas cannot show around the rounded button at
// fractional browser zoom levels.
const googleMediumButtonHeight = 32;
const googleProviderActionHeight = 40;
const googleProviderScale = googleProviderActionHeight / googleMediumButtonHeight;
const googleProviderOverscan = 2;
const googleChallengeLeases = new WeakMap<Props['getChallenge'], Promise<GoogleChallenge>>();

export function GoogleIdentityButton({
  disabled,
  getChallenge,
  loginPage = false,
  onAttempt,
  onCredential,
  onError,
  ready = true,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLDivElement>(null);
  const disabledRef = useRef(disabled);
  const getChallengeRef = useRef(getChallenge);
  const onAttemptRef = useRef(onAttempt);
  const onCredentialRef = useRef(onCredential);
  const onErrorRef = useRef(onError);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [resizing, setResizing] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  const refreshChallenge = useCallback(() => {
    setExpired(false);
    setLoading(true);
    setGeneration(value => value + 1);
  }, []);

  getChallengeRef.current = getChallenge;
  onAttemptRef.current = onAttempt;
  onCredentialRef.current = onCredential;
  onErrorRef.current = onError;
  disabledRef.current = disabled;

  useEffect(() => {
    if (!env.GOOGLE_SIGN_IN_ENABLED) {
      setLoading(false);
      return;
    }

    if (!env.GOOGLE_CLIENT_ID) {
      setLoading(false);
      onErrorRef.current(new Error('Google sign-in is not configured.'));
      return;
    }

    if (!ready) {
      setExpired(false);
      setLoading(true);
      setResizing(false);
      return;
    }

    let cancelled = false;
    let googleIdentity: GoogleAccountsId | undefined;
    let providerDocument: Document | undefined;
    let challengeExpired = false;
    let exchanging = false;
    let expiresAt: number | undefined;
    let expiryTimer: number | undefined;
    let resizeFrame: number | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let providerRenderSequence = 0;
    let pendingVisualWidth = 0;
    let renderedVisualWidth = 0;

    const expireChallenge = (renew = false) => {
      if (cancelled || challengeExpired) return;
      challengeExpired = true;
      providerRenderSequence += 1;
      pendingVisualWidth = 0;
      resizeObserver?.disconnect();
      if (resizeFrame !== undefined) window.cancelAnimationFrame(resizeFrame);
      buttonRef.current?.replaceChildren();
      setResizing(false);
      if (renew) {
        refreshChallenge();
      } else {
        setLoading(false);
        setExpired(true);
      }
    };

    // A hidden tab may resume before its throttled timer fires. Renew only a
    // visible, expired operation and never replace an exchange in flight.
    const renewIfExpired = () => {
      if (cancelled || challengeExpired || exchanging || document.hidden ||
          expiresAt === undefined || Date.now() < expiresAt) return;
      expireChallenge(true);
    };

    const measureVisualWidth = () => {
      const container = containerRef.current;
      if (!container) return 0;
      const availableWidth = container.getBoundingClientRect().width;
      return Math.min(400, Math.max(1, Math.floor(availableWidth)));
    };

    const createProviderHost = (visualWidth: number, hidden: boolean) => {
      const mount = providerDocument?.body;
      if (cancelled || challengeExpired || !mount || !googleIdentity) return null;

      const providerWidth = loginPage
        ? Math.min(400, Math.ceil(visualWidth / googleProviderScale) + googleProviderOverscan)
        : visualWidth;
      const providerHost = mount.ownerDocument.createElement('div');
      providerHost.dataset.googleButtonHost = 'true';
      if (hidden) {
        Object.assign(providerHost.style, {
          inset: '0 auto auto 0',
          pointerEvents: 'none',
          position: 'absolute',
        });
      }
      mount.appendChild(providerHost);
      googleIdentity.renderButton(providerHost, {
        shape: 'rectangular',
        // Google documents that medium buttons remain generic instead of
        // displaying account profile details. Keep identity-management
        // dialogs large; the public login page uses the stable label.
        size: loginPage ? 'medium' : 'large',
        text: 'continue_with',
        // Use Google's white outline presentation in every Kanban theme so
        // the provider action has one stable branded appearance.
        theme: 'outline',
        type: 'standard',
        // GIS renders a fixed-width provider surface. Re-rendering when the
        // containing row changes size keeps that surface aligned instead of
        // exposing its white transport canvas or clipping its label.
        width: providerWidth,
      });
      return providerHost;
    };

    const resizeProviderButton = async () => {
      const mount = providerDocument?.body;
      const visualWidth = measureVisualWidth();
      if (cancelled || challengeExpired || !mount || visualWidth === 0 || visualWidth === pendingVisualWidth) return;
      if (visualWidth === renderedVisualWidth) {
        if (pendingVisualWidth !== 0) {
          providerRenderSequence += 1;
          pendingVisualWidth = 0;
        }
        return;
      }

      const renderSequence = ++providerRenderSequence;
      pendingVisualWidth = visualWidth;
      setResizing(true);
      const providerHost = createProviderHost(visualWidth, true);
      if (!providerHost) {
        pendingVisualWidth = 0;
        setResizing(false);
        return;
      }
      await waitForGoogleButtonPresentation(providerHost);
      if (cancelled || challengeExpired || renderSequence !== providerRenderSequence) {
        providerHost.remove();
        if (!cancelled && pendingVisualWidth === 0) setResizing(false);
        return;
      }

      Array.from(mount.children).forEach((child) => {
        if (child !== providerHost) child.remove();
      });
      providerHost.removeAttribute('style');
      pendingVisualWidth = 0;
      renderedVisualWidth = visualWidth;
      setResizing(false);
    };

    const render = async () => {
      const challengeSource = getChallengeRef.current;
      setUnavailable(false);
      try {
        const challenge = await acquireGoogleChallenge(challengeSource);
        if (cancelled || !buttonRef.current) return;
        const provider = await loadGoogleIdentityServices(buttonRef.current);
        if (cancelled) return;
        providerDocument = provider.document;
        googleIdentity = provider.id;
        expiresAt = Date.parse(challenge.expiresAt);
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          throw new Error('Google sign-in expired before it could be verified. Try again.');
        }
        googleIdentity.initialize({
          button_auto_select: false,
          callback: (response) => {
            if (cancelled || challengeExpired || exchanging || disabledRef.current) return;
            onAttemptRef.current();
            if (!response.credential) {
              onErrorRef.current(new Error('Google sign-in did not return a credential.'));
              return;
            }
            if (Date.now() >= Date.parse(challenge.expiresAt)) {
              onErrorRef.current(new Error('Google sign-in expired before it could be verified. Try again.'));
              expireChallenge();
              return;
            }
            exchanging = true;
            window.clearTimeout(expiryTimer);
            void onCredentialRef.current(challenge.handle, response.credential).catch((exception: unknown) => {
              if (cancelled) return;
              expireChallenge();
              onErrorRef.current(exception);
            });
          },
          client_id: env.GOOGLE_CLIENT_ID,
          nonce: challenge.nonce,
          use_fedcm_for_button: false,
        });
        const visualWidth = measureVisualWidth();
        const providerHost = visualWidth > 0 ? createProviderHost(visualWidth, false) : null;
        if (!providerHost) {
          throw new Error('Google sign-in button has no visible layout area.');
        }
        await waitForGoogleButtonPresentation(providerHost);
        if (cancelled || challengeExpired) return;
        renderedVisualWidth = visualWidth;
        setResizing(false);
        setLoading(false);
        resizeObserver = new ResizeObserver(() => {
          if (resizeFrame !== undefined) window.cancelAnimationFrame(resizeFrame);
          resizeFrame = window.requestAnimationFrame(() => {
            resizeFrame = undefined;
            void resizeProviderButton();
          });
        });
        const container = containerRef.current;
        if (container) resizeObserver.observe(container);
        const scheduleExpiry = () => {
          if (cancelled || challengeExpired || exchanging || expiresAt === undefined) return;
          const delay = expiresAt - Date.now();
          if (delay <= 0) renewIfExpired();
          else expiryTimer = window.setTimeout(scheduleExpiry, delay);
        };
        document.addEventListener('visibilitychange', renewIfExpired);
        scheduleExpiry();
      } catch (exception) {
        if (!cancelled) {
          if (exception instanceof KanbanApiError && exception.status === 503 && exception.code === 'google_sign_in_unavailable') {
            setUnavailable(true);
          } else {
            expireChallenge();
            onErrorRef.current(exception instanceof Error ? exception : new Error('Google sign-in is unavailable.'));
          }
          setLoading(false);
        }
      }
    };
    void render();
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', renewIfExpired);
      buttonRef.current?.replaceChildren();
      resizeObserver?.disconnect();
      if (resizeFrame !== undefined) window.cancelAnimationFrame(resizeFrame);
      if (expiryTimer !== undefined) window.clearTimeout(expiryTimer);
    };
  }, [loginPage, ready, generation, refreshChallenge]);

  if (!env.GOOGLE_SIGN_IN_ENABLED) return null;
  if (!env.GOOGLE_CLIENT_ID) return null;
  if (unavailable) return <Stack spacing={1} sx={{ width: '100%', maxWidth: 400 }}>
    <GoogleActionButton disabled loginPage={loginPage} />
    <Alert severity="info">Google sign-in is unavailable in this environment. Use another linked sign-in method.</Alert>
  </Stack>;
  const showPlaceholder = !expired && (loading || resizing || !ready);
  return (
    <Box
      ref={containerRef}
      sx={{
        alignItems: 'center',
        display: 'flex',
        maxWidth: 400,
        minWidth: 0,
        minHeight: 40,
        position: 'relative',
        width: '100%',
      }}
    >
      {showPlaceholder && (
        <Box
          sx={{
            alignItems: 'center',
            display: 'flex',
            inset: 0,
            position: 'absolute',
            width: '100%',
            zIndex: 1,
          }}
        >
          <GoogleButtonLoadingPlaceholder />
        </Box>
      )}
      {expired && (
        <GoogleActionButton
          disabled={disabled}
          loginPage={loginPage}
          onClick={refreshChallenge}
        />
      )}
      <Box
        aria-label="Continue with Google"
        aria-disabled={disabled}
        ref={buttonRef}
        sx={{
          display: expired ? 'none' : 'flex',
          height: googleProviderActionHeight,
          minHeight: googleProviderActionHeight,
          // Keep the cross-origin provider fully laid out while the stable
          // placeholder covers it. `visibility: hidden` causes GIS to defer
          // one internal typography/layout pass until reveal, which produces
          // a visible label snap. Opacity preserves layout and paint timing.
          opacity: expired || showPlaceholder ? 0 : disabled ? 0.5 : 1,
          // GIS positions its transport iframe with negative margins. Clip
          // those margins so only Google's requested button surface paints
          // inside the Kanban action row.
          overflow: 'hidden',
          borderRadius: '4px',
          pointerEvents: disabled || expired || showPlaceholder ? 'none' : 'auto',
          position: 'relative',
          visibility: 'visible',
          width: '100%',
          // Overscan clips the provider's right border as well as its canvas.
          // Restore a complete outline without intercepting Google's control.
          '&::after': {
            border: '1px solid #dadce0',
            borderRadius: 'inherit',
            boxSizing: 'border-box',
            content: '""',
            inset: 0,
            pointerEvents: 'none',
            position: 'absolute',
            zIndex: 1,
          },
          '& > iframe': {
            border: 0,
            flexShrink: 0,
            height: loginPage ? `${googleMediumButtonHeight}px !important` : '100% !important',
            transform: loginPage ? `scale(${googleProviderScale})` : 'none',
            transformOrigin: 'left top',
            width: loginPage
              ? `calc(${100 / googleProviderScale}% + ${googleProviderOverscan}px) !important`
              : '100% !important',
          },
        }}
      />
    </Box>
  );
}

async function waitForGoogleButtonPresentation(mount: HTMLElement): Promise<void> {
  const iframe = mount.querySelector('iframe');
  if (iframe) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(fallbackTimer);
        resolve();
      };
      const fallbackTimer = window.setTimeout(finish, 1500);
      iframe.addEventListener('load', finish, { once: true });
    });
  }

  // The GIS iframe has no public presentation-ready callback and can still
  // replace its transport/fallback nodes shortly after `load`. Keep it hidden
  // until the containing mount has remained mutation-quiet, then allow two
  // browser paint opportunities before replacing the stable placeholder.
  await waitForMutationQuietPeriod(mount);
  await waitForProviderInternalPaint();
  await nextAnimationFrame();
  await nextAnimationFrame();
}

function waitForProviderInternalPaint(): Promise<void> {
  // The cross-origin GIS frame performs one final internal rewrite after its
  // outer mount becomes quiet. That mutation cannot be observed from Kanban,
  // so retain the placeholder for a small measured stabilization window.
  return new Promise((resolve) => window.setTimeout(resolve, 250));
}

function waitForMutationQuietPeriod(
  mount: HTMLElement,
  quietPeriodMs = 200,
  maximumWaitMs = 1500,
): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    let quietTimer = window.setTimeout(finish, quietPeriodMs);
    const maximumTimer = window.setTimeout(finish, maximumWaitMs);
    const observer = new MutationObserver(() => {
      window.clearTimeout(quietTimer);
      quietTimer = window.setTimeout(finish, quietPeriodMs);
    });

    function finish() {
      if (settled) return;
      settled = true;
      observer.disconnect();
      window.clearTimeout(quietTimer);
      window.clearTimeout(maximumTimer);
      resolve();
    }

    observer.observe(mount, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
  });
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

function GoogleButtonLoadingPlaceholder() {
  return (
    <Box
      aria-label="Loading Google sign-in"
      role="status"
      sx={{
        alignItems: 'center',
        backgroundColor: '#ffffff',
        border: '1px solid #747775',
        borderRadius: '5px',
        display: 'flex',
        height: googleProviderActionHeight,
        justifyContent: 'center',
        width: '100%',
      }}
    >
      <CircularProgress size={16} sx={{ color: '#5f6368' }} />
    </Box>
  );
}

function GoogleActionButton({
  disabled,
  loginPage,
  onClick,
}: {
  disabled: boolean;
  loginPage: boolean;
  onClick?: () => void;
}) {
  return (
    <Button
      disabled={disabled}
      fullWidth
      onClick={onClick}
      startIcon={<GoogleMark />}
      sx={{
        backgroundColor: '#ffffff',
        borderColor: '#747775',
        borderRadius: '4px',
        color: '#1f1f1f',
        fontFamily: 'Roboto, Arial, sans-serif',
        fontSize: loginPage ? '17.5px' : '14px',
        fontWeight: 500,
        letterSpacing: 'normal',
        lineHeight: '20px',
        minHeight: googleProviderActionHeight,
        flexShrink: 0,
        paddingLeft: loginPage ? '41.25px' : '38px',
        paddingRight: '13.75px',
        position: 'relative',
        textTransform: 'none',
        '&.Mui-disabled': {
          backgroundColor: '#ffffff',
          borderColor: '#747775',
          color: '#1f1f1f',
          opacity: 1,
        },
        '&:hover': {
          backgroundColor: '#f8faff',
          borderColor: '#d2e3fc',
        },
        '& .MuiButton-startIcon': {
          left: '13px',
          position: 'absolute',
          flexShrink: 0,
          margin: 0,
          '& img': {
            height: loginPage ? '22.5px' : '18px',
            width: loginPage ? '22.5px' : '18px',
          },
        },
      }}
      variant="outlined"
    >
      {onClick ? 'Refresh Google sign-in' : 'Continue with Google'}
    </Button>
  );
}

export function GoogleMark() {
  return (
    <img
      alt=""
      aria-hidden="true"
      height="18"
      src={googleMark}
      style={{ background: '#fff', borderRadius: '50%', objectFit: 'contain' }}
      width="18"
    />
  );
}

function acquireGoogleChallenge(
  source: Props['getChallenge'],
): Promise<GoogleChallenge> {
  const existing = googleChallengeLeases.get(source);
  if (existing) return existing;

  // Share only a pending request (including Strict Mode replay). Reopening
  // the same screen must never pick up a settled or expired challenge.
  const challenge = source().finally(() => googleChallengeLeases.delete(source));
  googleChallengeLeases.set(source, challenge);
  return challenge;
}

// GIS owns document-global configuration. Keep each nonce and callback in one
// same-origin document. A resize renders within it, a renewal disposes of it.
function loadGoogleIdentityServices(mount: HTMLElement): Promise<{ document: Document; id: GoogleAccountsId }> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.title = 'Google sign-in';
    frame.src = '/google-button.html';
    const timeout = window.setTimeout(fail, 15_000);

    function fail() {
      window.clearTimeout(timeout);
      frame.remove();
      reject(new Error('Google sign-in failed to load.'));
    }

    frame.addEventListener('error', fail, { once: true });
    frame.addEventListener('load', () => {
      const doc = frame.contentDocument;
      if (!doc || doc.body?.id !== 'google-button') return fail();
      const script = doc.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.addEventListener('load', () => {
        const id = doc.defaultView?.google?.accounts?.id;
        if (!id) return fail();
        window.clearTimeout(timeout);
        resolve({ document: doc, id });
      }, { once: true });
      script.addEventListener('error', fail, { once: true });
      doc.head.appendChild(script);
    }, { once: true });
    mount.replaceChildren(frame);
  });
}

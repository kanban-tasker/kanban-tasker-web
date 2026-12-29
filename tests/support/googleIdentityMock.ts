/** Serialized into the synthetic GIS response; no provider request or credential leaves the fixture. */
export function installGoogleIdentityMock() {
  const harness = window.parent;
  let initialized = false;
  window.google = {
    accounts: {
      id: {
        initialize(configuration) {
          if (initialized) throw new Error('Google SDK initialized twice on one document');
          initialized = true;
          harness.__googleInitializeCount = (harness.__googleInitializeCount || 0) + 1;
          harness.__googlePreviousCallback = harness.__googleCredentialCallback;
          harness.__googleCredentialCallback = configuration.callback;
          harness.__googleNonce = configuration.nonce;
        },
        renderButton(parent, options) {
          const captured = { ...options, width: Number(options.width) };

          harness.__googleButtonOptions = captured;
          harness.__googleButtonOptionsHistory = [
            ...(harness.__googleButtonOptionsHistory || []),
            captured,
          ];

          const transport = document.createElement('div');

          transport.style.height = options.size === 'medium' ? '32px' : '40px';
          transport.style.width = options.width + 'px';

          const iframe = document.createElement('iframe');

          iframe.style.display = 'none';
          iframe.src = 'https://accounts.google.com/mock-button-frame';
          iframe.addEventListener(
            'load',
            () => {
              setTimeout(() => parent.setAttribute('data-google-layout', 'stable'), 75);
            },
            { once: true },
          );
          transport.appendChild(iframe);

          const button = document.createElement('button');

          button.textContent = 'Continue with Google';
          button.addEventListener('click', () =>
            harness.__googleCredentialCallback({ credential: 'mock-google-jwt' }),
          );
          transport.appendChild(button);
          parent.appendChild(transport);
        },
      },
    },
  };
}

declare global {
  interface Window {
    __googleInitializeCount: number;
    __googleNonce: string;
    __googlePreviousCallback?: (response: { credential?: string }) => void;
    __googleCredentialCallback: (response: { credential?: string }) => void;
    __googleButtonOptions: Record<string, unknown> & { width: number };
    __googleButtonOptionsHistory: (Record<string, unknown> & { width: number })[];
  }
}

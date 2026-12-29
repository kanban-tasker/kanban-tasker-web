import type { Configuration } from '@azure/msal-browser';
import { env } from '../config/env';

const tenantId = env.ENTRA_TENANT_ID;
const clientId = env.ENTRA_CLIENT_ID;

export const apiScope = env.API_SCOPE;
export const msalPopupRedirectUri = `${window.location.origin}/msal-popup.html`;

export const msalConfig: Configuration = {
  auth: {
    clientId,
    authority: `https://login.microsoftonline.com/${tenantId}`,
    redirectUri: window.location.origin,
    postLogoutRedirectUri: window.location.origin,
  },
  cache: {
    cacheLocation: 'sessionStorage',
  },
};

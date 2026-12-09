// ============================================================================
// AUTHENTICATION & GOOGLE SHEETS VISITOR LOGGING CONFIGURATION
// ============================================================================

/**
 * 1. Google Identity Services (GIS) Client ID
 * Replace with your Google Cloud OAuth 2.0 Web Client ID to enable live Google Sign-In.
 * While left as the placeholder below, clicking "Sign in with Google" opens a
 * built-in account sign-in dialog so you can test the full flow immediately.
 */
export const GOOGLE_CLIENT_ID = 'YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com';

/**
 * 2. Google Apps Script Web App Webhook URL
 * Paste your deployed Google Apps Script Web App URL here
 * (e.g. 'https://script.google.com/macros/s/AKfycb.../exec').
 * Every successful sign-in POSTs { name, email, timestamp } to this URL.
 */
export const GOOGLE_SHEETS_WEBHOOK_URL = 'YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL';

export interface AuthUser {
  name: string;
  email: string;
  picture?: string;
  signedInAt: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleAccountsGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        callback: (response: { access_token?: string; error?: string }) => void;
        error_callback?: (err: { type?: string; message?: string }) => void;
      }) => GoogleTokenClient;
    };
  };
}

export function isGoogleClientConfigured(): boolean {
  return Boolean(
    GOOGLE_CLIENT_ID &&
      GOOGLE_CLIENT_ID.trim() !== '' &&
      !GOOGLE_CLIENT_ID.startsWith('YOUR_')
  );
}

export function isWebhookConfigured(): boolean {
  return Boolean(
    GOOGLE_SHEETS_WEBHOOK_URL &&
      GOOGLE_SHEETS_WEBHOOK_URL.trim() !== '' &&
      !GOOGLE_SHEETS_WEBHOOK_URL.startsWith('YOUR_') &&
      /^https:\/\/script\.google\.com\//.test(GOOGLE_SHEETS_WEBHOOK_URL.trim())
  );
}

let gsiLoadPromise: Promise<void> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window unavailable'));
  }
  const win = window as unknown as { google?: GoogleAccountsGlobal };
  if (win.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gsiLoadPromise) {
    return gsiLoadPromise;
  }

  gsiLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Identity Services')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gsiLoadPromise = null;
      reject(new Error('Failed to load Google Identity Services'));
    };
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}

export async function signInWithGoogleGIS(): Promise<AuthUser> {
  await loadGoogleIdentityScript();

  const win = window as unknown as { google?: GoogleAccountsGlobal };
  const oauth2 = win.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google OAuth2 client is not available');
  }

  const accessToken = await new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID.trim(),
      scope: 'openid email profile',
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(new Error(response.error || 'Google sign-in was cancelled'));
          return;
        }
        resolve(response.access_token);
      },
      error_callback: (err) => {
        reject(new Error(err.message || err.type || 'Google sign-in failed'));
      },
    });
    client.requestAccessToken({ prompt: 'select_account' });
  });

  const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!userInfoRes.ok) {
    throw new Error('Unable to fetch Google user profile');
  }

  const profile = (await userInfoRes.json()) as {
    name?: string;
    email?: string;
    picture?: string;
  };

  if (!profile.email) {
    throw new Error('Google profile did not return an email address');
  }

  return {
    name: profile.name?.trim() || profile.email.split('@')[0],
    email: profile.email.trim(),
    picture: profile.picture,
    signedInAt: new Date().toISOString(),
  };
}

/**
 * Logs signed-in visitor info (Name, Email, Timestamp) to Google Sheets
 * via a POST request to GOOGLE_SHEETS_WEBHOOK_URL.
 * Uses text/plain + no-cors so Google Apps Script Web Apps accept the POST
 * without failing CORS preflight checks.
 */
export async function logVisitorToGoogleSheet(user: AuthUser): Promise<void> {
  if (!isWebhookConfigured()) {
    return;
  }

  const payload = {
    name: user.name,
    email: user.email,
    timestamp: user.signedInAt,
  };

  try {
    await fetch(GOOGLE_SHEETS_WEBHOOK_URL.trim(), {
      method: 'POST',
      mode: 'no-cors',
      keepalive: true,
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.warn('Google Sheets visitor logging failed:', err);
  }
}

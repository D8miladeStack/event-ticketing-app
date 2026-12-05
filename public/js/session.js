import {
  getCurrentUser,
  login as loginRequest,
  logout as logoutRequest,
  signup as signupRequest
} from './api.js';

import {
  clearAccessToken,
  setAccessToken
} from './authToken.js';

let session = {
  user: null,
  status: 'unknown'
};

function notifySessionChanged() {
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('gather:session-changed'));
  }
}

function setSession(user, status) {
  session = { user, status };
  notifySessionChanged();
  return getSession();
}

export function getSession() {
  return { ...session };
}

export async function initializeSession() {
  session = { user: null, status: 'loading' };
  try {
    const { user } = await getCurrentUser();
    return setSession(user, 'authenticated');
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') {
      clearAccessToken();
      return setSession(null, 'anonymous');
    }
    return setSession(null, 'error');
  }
}

export async function signIn(email, password, role) {
  const result = await loginRequest({ email, password, role });
  setAccessToken(result.token);
  return setSession(result.user, 'authenticated');
}

export async function signUp({
  email,
  password,
  role,
  organizerInviteCode,
  staffInviteCode
}) {
  const result = await signupRequest({
    email,
    password,
    ...(role ? { role } : {}),
    ...(organizerInviteCode ? { organizerInviteCode } : {}),
    ...(staffInviteCode ? { staffInviteCode } : {})
  });
  setAccessToken(result.token);
  return setSession(result.user, 'authenticated');
}

export async function logout() {
  try {
    await logoutRequest();
    clearAccessToken();
    return setSession(null, 'anonymous');
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') {
      clearAccessToken();
      return setSession(null, 'anonymous');
    }
    setSession(null, 'error');
    throw error;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('gather:session-expired', () => {
    clearAccessToken();
    setSession(null, 'anonymous');
  });
}

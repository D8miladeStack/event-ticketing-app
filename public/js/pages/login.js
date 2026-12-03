import { signIn } from '../session.js';

function showStatus(element, message, type = 'info') {
  element.hidden = !message;
  element.className = `feedback feedback-${type}`;
  element.textContent = message;
}

export function initializeLoginPage(root = document, navigate = (path) => {
  window.location.assign(path);
}) {
  const form = root.querySelector('#login-form');
  const status = root.querySelector('#page-status');
  const submit = form.querySelector('button[type="submit"]');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    submit.disabled = true;
    showStatus(status, 'Signing in…');

    try {
      const session = await signIn(
        String(data.get('email') ?? '').trim(),
        String(data.get('password') ?? '')
      );
      showStatus(status, 'You are signed in.', 'success');
      const destination = session.user.role === 'organizer'
        ? '/organizer.html'
        : session.user.role === 'staff'
          ? '/checkin.html'
          : '/tickets.html';
      navigate(destination);
    } catch (error) {
      showStatus(status, error.message || 'Sign in failed. Please try again.', 'error');
      submit.disabled = false;
    }
  });
}

if (typeof document !== 'undefined') {
  const form = document.querySelector('#login-form');
  if (form) {
    initializeLoginPage();
  }
}

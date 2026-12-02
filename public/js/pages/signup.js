import { signUp } from '../session.js';

function showStatus(element, message, type = 'info') {
  element.hidden = !message;
  element.className = `feedback feedback-${type}`;
  element.textContent = message;
}

export function initializeSignupPage(root = document, navigate = (path) => {
  window.location.assign(path);
}) {
  const form = root.querySelector('#signup-form');
  const status = root.querySelector('#page-status');
  const submit = form.querySelector('button[type="submit"]');
  const organizerToggle = form.querySelector('[name="organizerAccess"]');
  const organizerField = root.querySelector('#organizer-invitation-field');
  const inviteInput = form.querySelector('[name="organizerInviteCode"]');

  organizerToggle.addEventListener('change', () => {
    organizerField.hidden = !organizerToggle.checked;
    inviteInput.required = organizerToggle.checked;
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const role = organizerToggle.checked ? 'organizer' : 'attendee';
    submit.disabled = true;
    showStatus(status, 'Creating your account…');

    try {
      const session = await signUp({
        email: String(data.get('email') ?? '').trim(),
        password: String(data.get('password') ?? ''),
        role,
        organizerInviteCode: String(data.get('organizerInviteCode') ?? '').trim()
      });
      showStatus(status, 'Your account is ready.', 'success');
      navigate(session.user.role === 'organizer' ? '/organizer.html' : '/tickets.html');
    } catch (error) {
      showStatus(status, error.message || 'Account creation failed. Please try again.', 'error');
      submit.disabled = false;
    }
  });
}

if (typeof document !== 'undefined') {
  const form = document.querySelector('#signup-form');
  if (form) {
    initializeSignupPage();
  }
}

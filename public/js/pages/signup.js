import { signUp } from '../session.js';

function showStatus(element, message, type = 'info') {
  element.hidden = !message;
  element.className = `feedback feedback-${type}`;
  element.textContent = message;
}

function destinationForRole(role) {
  if (role === 'organizer') return '/organizer.html';
  if (role === 'staff') return '/checkin.html';
  return '/tickets.html';
}

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const temporaryInput = document.createElement('textarea');
  temporaryInput.value = value;
  temporaryInput.setAttribute('readonly', '');
  temporaryInput.style.position = 'absolute';
  temporaryInput.style.left = '-9999px';
  document.body.append(temporaryInput);
  temporaryInput.select();
  const copied = document.execCommand('copy');
  temporaryInput.remove();
  if (!copied) throw new Error('Copy is not available in this browser.');
}

function saveAccountId(role, accountId) {
  const file = new Blob(
    [`Gather ${role} account ID\n${accountId}\n`],
    { type: 'text/plain;charset=utf-8' }
  );
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `gather-${role}-account-id.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function initializeSignupPage(root = document, navigate = (path) => {
  window.location.assign(path);
}) {
  const form = root.querySelector('#signup-form');
  const status = root.querySelector('#page-status');
  if (!form || !status) return;

  const submit = form.querySelector('button[type="submit"]');
  const organizerField = root.querySelector('#organizer-invitation-field');
  const staffField = root.querySelector('#staff-invitation-field');
  const organizerInput = form.querySelector('[name="organizerInviteCode"]');
  const staffInput = form.querySelector('[name="staffInviteCode"]');
  const idPanel = root.querySelector('#account-id-result');
  const idRole = root.querySelector('#account-id-role');
  const idValue = root.querySelector('#account-id-value');
  const copyButton = root.querySelector('#copy-account-id');
  const saveButton = root.querySelector('#save-account-id');
  const continueButton = root.querySelector('#continue-to-dashboard');
  let createdRole = null;
  let createdId = null;

  function updateRoleFields() {
    const selectedRole = String(new FormData(form).get('role') ?? 'attendee');
    const needsOrganizerCode = selectedRole === 'organizer';
    const needsStaffCode = selectedRole === 'staff';
    organizerField.hidden = !needsOrganizerCode;
    staffField.hidden = !needsStaffCode;
    organizerInput.required = needsOrganizerCode;
    staffInput.required = needsStaffCode;
  }

  form.querySelectorAll('[name="role"]').forEach((radio) => {
    radio.addEventListener('change', updateRoleFields);
  });
  updateRoleFields();

  copyButton?.addEventListener('click', async () => {
    try {
      await copyText(createdId);
      showStatus(status, 'Your account ID has been copied.', 'success');
    } catch (error) {
      showStatus(status, error.message || 'The account ID could not be copied.', 'error');
    }
  });

  saveButton?.addEventListener('click', () => {
    if (createdId && createdRole) saveAccountId(createdRole, createdId);
  });

  continueButton?.addEventListener('click', () => {
    if (createdRole) navigate(destinationForRole(createdRole));
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const role = String(data.get('role') ?? 'attendee');
    submit.disabled = true;
    showStatus(status, 'Creating your account…');

    try {
      const session = await signUp({
        email: String(data.get('email') ?? '').trim(),
        password: String(data.get('password') ?? ''),
        role,
        organizerInviteCode: String(data.get('organizerInviteCode') ?? '').trim(),
        staffInviteCode: String(data.get('staffInviteCode') ?? '').trim()
      });

      if (session.user.role === 'attendee') {
        showStatus(status, 'Your attendee account is ready.', 'success');
        navigate('/tickets.html');
        return;
      }

      createdRole = session.user.role;
      createdId = session.user.id;
      idRole.textContent = createdRole === 'organizer'
        ? 'This is your Organizer ID.'
        : 'This is your Staff ID.';
      idValue.textContent = createdId;
      idPanel.hidden = false;
      showStatus(
        status,
        `Your ${createdRole} account is ready. Copy or save your ID before continuing.`,
        'success'
      );
      form.hidden = true;
    } catch (error) {
      showStatus(status, error.message || 'Account creation failed. Please try again.', 'error');
      submit.disabled = false;
    }
  });
}

if (typeof document !== 'undefined') {
  const form = document.querySelector('#signup-form');
  if (form) initializeSignupPage();
}

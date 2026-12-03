import { el } from './ui.js';
import { getSession, initializeSession, logout } from './session.js';

function renderNavigation() {
  const nav = document.querySelector('#site-nav');
  if (!nav) {
    return;
  }

  const { user, status } = getSession();
  const links = [el('a', { href: '/index.html' }, 'Discover')];
  if (user?.role === 'attendee') {
    links.push(el('a', { href: '/tickets.html' }, 'My tickets'));
  } else if (user?.role === 'organizer') {
    links.push(el('a', { href: '/organizer.html' }, 'Organizer dashboard'));
  } else if (user?.role === 'staff') {
    links.push(el('a', { href: '/checkin.html' }, 'Staff check-in'));
  }

  if (user) {
    links.push(el('button', {
      className: 'nav-logout',
      type: 'button',
      onClick: async () => {
        try {
          await logout();
          window.location.assign('/index.html');
        } catch {
          window.alert('You could not be signed out. Check your connection and try again.');
        }
      }
    }, 'Log out'));
  } else {
    links.push(
      el('a', { href: '/login.html' }, 'Log in'),
      el('a', { href: '/signup.html' }, 'Sign up')
    );
    if (status === 'error') {
      links.push(el('span', { className: 'nav-status' }, 'Account status unavailable'));
    }
  }
  nav.replaceChildren(...links);
}

if (typeof document !== 'undefined') {
  window.addEventListener('gather:session-changed', renderNavigation);
  window.addEventListener('gather:session-expired', renderNavigation);
  void initializeSession().then(renderNavigation);
}

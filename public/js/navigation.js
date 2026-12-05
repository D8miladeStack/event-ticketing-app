
import { el } from './ui.js';
import { getSession, initializeSession, logout } from './session.js';

function renderNavigation() {
  const nav = document.querySelector('#site-nav');

  if (!nav) {
    return;
  }

  const { user, status } = getSession();

  document.body.classList.toggle(
    'dashboard-theme',
    user?.role === 'organizer' || user?.role === 'staff'
  );

  const currentPath = window.location.pathname;

  const links = [
    el('a', {
      href: '/index.html',
      'aria-current': currentPath === '/' || currentPath === '/index.html'
        ? 'page'
        : null
    }, 'Discover')
  ];

  if (user?.role === 'attendee') {
    links.push(
      el('a', {
        href: '/tickets.html',
        'aria-current': currentPath === '/tickets.html' ? 'page' : null
      }, 'My tickets')
    );
  } else if (user?.role === 'organizer') {
    links.push(
      el('a', {
        href: '/organizer.html',
        'aria-current': currentPath === '/organizer.html' ? 'page' : null
      }, 'Organizer dashboard')
    );
  } else if (user?.role === 'staff') {
    links.push(
      el('a', {
        href: '/checkin.html',
        'aria-current': currentPath === '/checkin.html' ? 'page' : null
      }, 'Staff check-in')
    );
  }

  if (user) {
    links.push(
      el('button', {
        className: 'nav-logout',
        type: 'button',

        onClick: async () => {
          try {
            await logout();
            window.location.assign('/index.html');
          } catch {
            window.alert(
              'You could not be signed out. Check your connection and try again.'
            );
          }
        }
      }, 'Log out')
    );
  } else {
    links.push(
      el('a', {
        href: '/login.html',
        'aria-current': currentPath === '/login.html' ? 'page' : null
      }, 'Log in'),

      el('a', {
        href: '/signup.html',
        'aria-current': currentPath === '/signup.html' ? 'page' : null
      }, 'Sign up')
    );

    if (status === 'error') {
      links.push(
        el('span', {
          className: 'nav-status'
        }, 'Account status unavailable')
      );
    }
  }

  nav.replaceChildren(...links);
}

if (typeof document !== 'undefined') {
  window.addEventListener('gather:session-changed', renderNavigation);
  window.addEventListener('gather:session-expired', renderNavigation);

  void initializeSession().then(renderNavigation);
}

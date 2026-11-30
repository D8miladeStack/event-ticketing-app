import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleX, Clock3, Ticket, Users } from 'lucide-react';

function App() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [userName, setUserName] = useState('');
  const [seats, setSeats] = useState(1);
  const [refCode, setRefCode] = useState('');
  const [message, setMessage] = useState(null);

  const fetchStatus = async () => {
    try {
      const res = await fetch('http://localhost:5000/api/status', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Status request failed with HTTP ${res.status}`);
      }
      setStatus(await res.json());
      setStatusError('');
    } catch (err) {
      console.error('Failed to fetch event status:', err);
      setStatusError('Could not connect to the event server. Check that it is running and try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const initialRefresh = window.setTimeout(fetchStatus, 0);
    const refreshInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') fetchStatus();
    }, 5000);
    const refreshOnVisibility = () => {
      if (document.visibilityState === 'visible') fetchStatus();
    };
    document.addEventListener('visibilitychange', refreshOnVisibility);

    return () => {
      window.clearTimeout(initialRefresh);
      window.clearInterval(refreshInterval);
      document.removeEventListener('visibilitychange', refreshOnVisibility);
    };
  }, []);

  const handleBook = async (e) => {
    e.preventDefault();
    setMessage(null);
    try {
      const res = await fetch('http://localhost:5000/api/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName, seats: Number(seats) })
      });
      const data = await res.json();
      if (data.success) {
        setMessage({ type: 'success', text: `Booking confirmed. Reference code: ${data.referenceCode}` });
        setUserName('');
        setSeats(1);
      } else {
        setMessage({
          type: data.code === 'PERSISTENCE_FAILURE' ? 'error' : 'warning',
          text: data.message
        });
      }
      fetchStatus();
    } catch {
      setMessage({ type: 'error', text: 'Booking failed. Check your connection and try again.' });
    }
  };

  const handleCancel = async (e) => {
    e.preventDefault();
    setMessage(null);
    try {
      const res = await fetch('http://localhost:5000/api/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refCode })
      });
      const data = await res.json();
      if (data.success) {
        let text = data.message;
        if (data.promotedUser) {
          text += ` ${data.promotedUser.booking.userName} was moved from the waitlist (${data.promotedUser.referenceCode}).`;
        }
        setMessage({ type: 'success', text });
        setRefCode('');
      } else {
        setMessage({ type: 'error', text: data.message });
      }
      fetchStatus();
    } catch {
      setMessage({ type: 'error', text: 'Cancellation failed. Check your connection and try again.' });
    }
  };

  if (loading) {
    return <main className="state-screen"><span className="spinner" /><p>Loading event details…</p></main>;
  }

  if (!status) {
    return (
      <main className="state-screen">
        <div className="state-card">
          <div className="state-icon error-icon"><AlertTriangle size={21} /></div>
          <h1>Event data unavailable</h1>
          <p>{statusError}</p>
          <button className="button button-primary" onClick={fetchStatus} type="button">Try again</button>
        </div>
      </main>
    );
  }

  const percentage = Math.min(100, Math.round((status.takenSeats / status.totalCapacity) * 100));
  const AlertIcon = message?.type ? {
    success: CheckCircle2,
    warning: AlertTriangle,
    error: CircleX
  }[message.type] : null;

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top"><span className="brand-icon"><Ticket size={17} /></span><span>Digital Skillup <span className="brand-divider">/</span> <span className="brand-subtitle">Ticketing</span></span></a>
        <span className="page-label">EVENT MANAGEMENT</span>
      </header>

      <main id="top" className="page-content">
        <section className="event-header" aria-labelledby="event-title">
          <div>
            <p className="eyebrow">Event overview</p>
            <h1 id="event-title">{status.eventName}</h1>
            <p className="event-subtitle">Manage ticket bookings and attendee capacity.</p>
          </div>
          <span className="year-tag">2026</span>
        </section>

        <section className="overview" aria-label="Event capacity overview">
          <div className="overview-card">
            <span className="metric-label">Total capacity</span>
            <span className="metric-value">{status.totalCapacity}</span>
            <span className="metric-note">seats</span>
          </div>
          <div className="overview-card">
            <span className="metric-label">Seats booked</span>
            <span className="metric-value">{status.takenSeats}</span>
            <span className="metric-note">{percentage}% of capacity</span>
          </div>
          <div className="overview-card">
            <span className="metric-label">Seats available</span>
            <span className="metric-value">{status.availableSeats}</span>
            <span className="metric-note">of {status.totalCapacity} total</span>
          </div>
          <div className="overview-card">
            <span className="metric-label">Waitlist</span>
            <span className="metric-value">{status.waitlist.length}</span>
            <span className="metric-note">{status.waitlist.length === 1 ? 'booking' : 'bookings'} waiting</span>
          </div>
        </section>

        <section className="capacity-section" aria-label="Seat occupancy">
          <div className="capacity-labels"><span>Seat occupancy</span><span>{status.takenSeats} / {status.totalCapacity} booked</span></div>
          <div className="progress-track" role="progressbar" aria-label="Seat occupancy" aria-valuenow={percentage} aria-valuemin="0" aria-valuemax="100">
            <span style={{ width: `${percentage}%` }} />
          </div>
        </section>

        {message && AlertIcon && (
          <div className={`feedback feedback-${message.type}`} role="status" aria-live="polite">
            <AlertIcon size={18} />
            <p>{message.text}</p>
            <button type="button" onClick={() => setMessage(null)} aria-label="Dismiss message"><CircleX size={17} /></button>
          </div>
        )}

        <section className="management-section" aria-labelledby="management-title">
          <div className="section-header">
            <div><h2 id="management-title">Manage bookings</h2><p>Create a booking or cancel one using its reference code.</p></div>
          </div>
          <div className="form-grid">
            <article className="panel">
              <div className="panel-heading"><div><h3>Book tickets</h3><p>Add an attendee to the event.</p></div><Ticket size={19} /></div>
              <form onSubmit={handleBook}>
                <div className="field">
                  <label htmlFor="attendee-name">Attendee name</label>
                  <input id="attendee-name" type="text" value={userName} onChange={(e) => setUserName(e.target.value)} required autoComplete="name" placeholder="Enter full name" />
                </div>
                <div className="field">
                  <label htmlFor="seat-count">Number of seats</label>
                  <input id="seat-count" type="number" min="1" value={seats} onChange={(e) => setSeats(e.target.value)} required />
                </div>
                <button className="button button-primary" type="submit">Create booking</button>
              </form>
            </article>

            <article className="panel">
              <div className="panel-heading"><div><h3>Cancel a booking</h3><p>Enter the reference code from the booking.</p></div><CircleX size={19} /></div>
              <form onSubmit={handleCancel}>
                <div className="field">
                  <label htmlFor="reference-code">Reference code</label>
                  <input id="reference-code" type="text" value={refCode} onChange={(e) => setRefCode(e.target.value)} required placeholder="e.g. REF-7J3XI0" />
                </div>
                <p className="form-note"><Clock3 size={14} /> If seats become available, the next eligible waitlist booking is promoted.</p>
                <button className="button button-secondary" type="submit">Cancel booking</button>
              </form>
            </article>
          </div>
        </section>

        <section className="attendees-section" aria-labelledby="attendees-title">
          <div className="section-header attendee-header">
            <div><h2 id="attendees-title">Attendees</h2><p>Current bookings and waitlist.</p></div>
            <span className="attendee-total"><Users size={16} /> {status.bookings.length} {status.bookings.length === 1 ? 'booking' : 'bookings'}</span>
          </div>
          <div className="attendee-grid">
            <section className="panel list-panel" aria-labelledby="confirmed-title">
              <div className="list-heading"><h3 id="confirmed-title">Confirmed bookings</h3><span>{status.bookings.length}</span></div>
              {status.bookings.length === 0 ? (
                <p className="empty-state">No confirmed bookings.</p>
              ) : (
                <div className="booking-list">
                  {status.bookings.map(([code, booking]) => (
                    <div key={code} className="booking-row">
                      <div className="booking-person"><span className="person-name">{booking.userName}</span><span className="reference-code">{code}</span></div>
                      <span className="seat-count">{booking.seats} {booking.seats === 1 ? 'seat' : 'seats'}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="panel list-panel" aria-labelledby="waitlist-title">
              <div className="list-heading"><h3 id="waitlist-title">Waitlist</h3><span>{status.waitlist.length}</span></div>
              {status.waitlist.length === 0 ? (
                <p className="empty-state">No one is currently on the waitlist.</p>
              ) : (
                <div className="booking-list">
                  {status.waitlist.map((item, index) => (
                    <div key={`${item.userName}-${index}`} className="booking-row">
                      <div className="booking-person"><span className="person-name"><span className="queue-position">{index + 1}.</span> {item.userName}</span><span className="reference-code">Position {index + 1}</span></div>
                      <span className="seat-count">{item.requestedSeats} {item.requestedSeats === 1 ? 'seat' : 'seats'}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </section>

        <footer className="page-footer"><span>Digital Skillup Conference 2026</span><span>Event ticket management</span></footer>
      </main>
    </div>
  );
}

export default App;

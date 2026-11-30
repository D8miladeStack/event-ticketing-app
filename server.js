
import express from 'express';
import cors from 'cors';
import { EventBookingSystem } from './booking.js';
import { pathToFileURL } from 'node:url';

// Create an API instance using the supplied booking system.
export function createApp(system) {
  const app = express();

  app.use(cors());
  app.use(express.json());
  app.use((error, req, res, next) => {
    if (res.headersSent) {
      return next(error);
    }

    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({
        success: false,
        message: 'Malformed JSON request body.'
      });
    }

    const statusCode = error?.statusCode ?? error?.status;
    if (Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 500) {
      return res.status(statusCode).json({
        success: false,
        message: statusCode === 413
          ? 'Request body is too large.'
          : 'Invalid request.'
      });
    }

    console.error('Unhandled API error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error.'
    });
  });

  // 1. GET: Fetch event status, bookings, and waitlist
  app.get('/api/status', (req, res) => {
    const currentTakenSeats = system.getBookedSeats();

    res.json({
      eventName: system.eventName,
      totalCapacity: system.totalCapacity,
      takenSeats: currentTakenSeats,
      availableSeats: system.totalCapacity - currentTakenSeats,
      bookings: Array.from(system.bookings.entries()),
      waitlist: system.waitlist.toArray()
    });
  });

  // 2. POST: Book a ticket
  app.post('/api/book', (req, res) => {
    const { userName, seats } = req.body ?? {};

    const requestedSeats = typeof seats === 'number'
      ? seats
      : typeof seats === 'string' && /^\d+$/.test(seats.trim())
        ? Number(seats)
        : Number.NaN;

    if (
      typeof userName !== 'string' ||
      userName.trim() === '' ||
      !Number.isSafeInteger(requestedSeats) ||
      requestedSeats <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: 'Attendee name and a positive whole-number seat count are required.'
      });
    }

    const result = system.bookTicket(userName.trim(), requestedSeats);

    res.status(result.code === 'PERSISTENCE_FAILURE' ? 500 : 200).json(result);
  });

  // 3. POST: Cancel a ticket and trigger waitlist promotion
  app.post('/api/cancel', (req, res) => {
    const { refCode } = req.body ?? {};

    if (typeof refCode !== 'string' || refCode.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Reference code is required.'
      });
    }

    const result = system.cancelTicket(refCode.trim().toUpperCase());

    const statusCode = result.code === 'PERSISTENCE_FAILURE'
      ? 500
      : result.success ? 200 : 404;

    res.status(statusCode).json(result);
  });

  return app;
}

// Non-mutating function to sort bookings by number of seats
export function sortBookingsBySeats(bookingsArray, ascending = true) {
  return [...bookingsArray].sort((a, b) => {
    return ascending
      ? a.seats - b.seats
      : b.seats - a.seats;
  });
}

// Non-mutating function to filter bookings by name
export function filterBookingsByName(bookingsArray, searchName) {
  return bookingsArray.filter((booking) =>
    booking.userName.toLowerCase().includes(searchName.toLowerCase())
  );
}

const PORT = 5000;

// Start the production server only when this file is executed directly.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const system = new EventBookingSystem(
    'Digital Skillup Conference 2026',
    100
  );

  const app = createApp(system);

  app.listen(PORT, () => {
    console.log(
      `Event Ticketing Backend API running on http://localhost:${PORT}`
    );
  });
}
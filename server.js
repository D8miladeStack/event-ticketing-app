import express from 'express';
import cors from 'cors';
import { EventBookingSystem } from './booking.js';
import { pathToFileURL } from 'node:url';

const app = express();
app.use(express.json());
app.use(cors());

// Initialize system with a capacity of 100 seats
const system = new EventBookingSystem("Digital Skillup Conference 2026", 100);

// 1. GET: Fetch event status, bookings, and waitlist
app.get('/api/status', (req, res) => {
  let currentTakenSeats = 0;
  for (let booking of system.bookings.values()) {
    currentTakenSeats += booking.seats;
  }
  
  res.json({
    eventName: system.eventName,
    totalCapacity: system.totalCapacity,
    takenSeats: currentTakenSeats,
    availableSeats: system.totalCapacity - currentTakenSeats,
    bookings: Array.from(system.bookings.entries()),
    waitlist: system.waitlist
  });
});

// 2. POST: Book a ticket
app.post('/api/book', (req, res) => {
  const { userName, seats } = req.body ?? {};
  const requestedSeats = typeof seats === 'number'
    ? seats
    : typeof seats === 'string' && seats.trim() !== ''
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
      message: "Attendee name and a positive whole-number seat count are required."
    });
  }

  const result = system.bookTicket(userName.trim(), requestedSeats);
  res.json(result);
});

// 3. POST: Cancel a ticket & trigger automatic waitlist promotion
app.post('/api/cancel', (req, res) => {
  const { refCode } = req.body ?? {};
  if (typeof refCode !== 'string' || refCode.trim() === '') {
    return res.status(400).json({ success: false, message: "Reference code is required." });
  }

  const result = system.cancelTicket(refCode.trim().toUpperCase());
  res.json(result);
});

// Non-mutating function to sort bookings by number of seats
export function sortBookingsBySeats(bookingsArray, ascending = true) {
  return [...bookingsArray].sort((a, b) => {
    return ascending ? a.seats - b.seats : b.seats - a.seats;
  });
}

// Non-mutating function to filter bookings by name
export function filterBookingsByName(bookingsArray, searchName) {
  return bookingsArray.filter(b => b.userName.toLowerCase().includes(searchName.toLowerCase()));
}

const PORT = 5000;

// Start the server only when this file is executed directly
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  app.listen(PORT, () => {
    console.log(`Event Ticketing Backend API running on http://localhost:${PORT}`);
  });
}
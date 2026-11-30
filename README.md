# 🎫 Event Ticketing and Booking System

An interactive, command-line interface (CLI) event ticketing and booking system built with **Node.js** as a capstone project for **Digital Skillup Africa 2.0**. 

This application manages seat allocations, enforces venue capacity limits, generates unique booking reference codes, handles ticket cancellations, and features an **automated waitlist promotion queue** that instantly moves waitlisted attendees into confirmed slots when seats open up.

---

## ✨ Key Features

* **Interactive CLI Menu**: Built using Node.js native `readline/promises` module for smooth, continuous terminal navigation.
* **Object-Oriented Architecture**: Clean modular design utilizing ES Modules (`import`/`export`), JavaScript `class` syntax, and `Map` data structures for efficient state management.
* **Real-Time Capacity Management**: Validates requested seats against the venue's total capacity before confirming any booking.
* **Automated Waitlist & Promotion**: Automatically routes excess ticket requests to a waitlist queue. When a booking is canceled, the system automatically promotes the next person in line and issues them a fresh reference code.
* **Robust Error Handling**: Gracefully handles invalid reference codes, mistyped inputs, and out-of-bounds menu selections without crashing.

---

## 🚀 Project Structure

```text
event-ticketing-app/
├── booking.js        # Core domain logic (EventBookingSystem class, Maps, waitlist)
├── index.js          # Interactive CLI interface, menu loops, and user prompts
├── server.js         # Express API for status, booking, and cancellation
├── server.test.js    # Automated unit and HTTP integration tests
├── ticketing-data.json # Local booking and waitlist persistence (ignored)
├── ticketing-data.example.json # Sanitized sample data
├── package.json      # Project metadata and ES module configuration
└── client/           # React and Vite frontend
```

## Running Build 1

Install the root and client dependencies with `npm install` in the repository
root and `npm install --prefix client` for the frontend.

- Start the CLI with `node index.js`.
- Start the API with `node server.js` (listens on port 5000).
- Start the frontend with `npm run dev --prefix client`.
- Run backend tests with `node --test`.
- Build the frontend with `npm.cmd run build --prefix client` and check it with
  `npm.cmd run lint --prefix client` on Windows.

The browser client calls the API at `http://localhost:5000`.

## Persistence scope

Build 1 persists data to the local `ticketing-data.json` file. Run only one
backend writer (the CLI or API server) against that file at a time; the frontend
does not access the file directly. JSON-file persistence does not coordinate
writes between multiple backend processes, so concurrent instances sharing the
same file can overwrite one another. No multi-process requirement appears in
the available project documentation. A future multi-process deployment
requires shared storage or write coordination.

The local `ticketing-data.json` file may contain attendee information and is
excluded from version control. Use `ticketing-data.example.json` for sanitized
sample data.
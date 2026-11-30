
import fs from 'fs';
import { randomInt, randomUUID } from 'node:crypto';

// Each node stores one waitlisted attendee and a reference to the next node.
class QueueNode {
  constructor(data) {
    this.data = data;
    this.next = null;
  }
}

// Linked-list implementation of a FIFO queue.
export class WaitlistQueue {
  constructor(items = []) {
    this.head = null;
    this.tail = null;
    this.length = 0;

    // Reconstruct the queue from existing saved data.
    for (const item of items) {
      this.enqueue(item);
    }
  }

  // Add an attendee to the back of the queue: O(1).
  enqueue(data) {
    const newNode = new QueueNode(data);

    if (this.isEmpty()) {
      this.head = newNode;
      this.tail = newNode;
    } else {
      this.tail.next = newNode;
      this.tail = newNode;
    }

    this.length++;
    return this.length;
  }

  // Remove and return the attendee at the front: O(1).
  dequeue() {
    if (this.isEmpty()) {
      return null;
    }

    const removedNode = this.head;
    this.head = this.head.next;
    this.length--;

    if (this.head === null) {
      this.tail = null;
    }

    return removedNode.data;
  }

  // Examine the first attendee without removing them: O(1).
  peek() {
    return this.head ? this.head.data : null;
  }

  isEmpty() {
    return this.length === 0;
  }

  // Convert the queue into an array for saving or displaying.
  toArray() {
    const items = [];
    let current = this.head;

    while (current !== null) {
      items.push(current.data);
      current = current.next;
    }

    return items;
  }

  // Compatibility with existing code that uses waitlist.map().
  map(callback) {
    return this.toArray().map(callback);
  }

  // Compatibility with existing code that uses waitlist.forEach().
  forEach(callback) {
    this.toArray().forEach(callback);
  }

  // Allow the queue to be used in for...of loops.
  [Symbol.iterator]() {
    return this.toArray()[Symbol.iterator]();
  }
}

export class EventBookingSystem {
  constructor(eventName, totalCapacity, dataFile = 'ticketing-data.json') {
    this.eventName = eventName;
    this.totalCapacity = totalCapacity;
    this.dataFile = dataFile;

    this.bookings = new Map();
    this.waitlist = new WaitlistQueue();

    // Load existing data when the system initializes.
    this.loadData();
  }

  // Calculate the total number of seats currently booked.
  getBookedSeats() {
    let totalSeats = 0;

    for (const booking of this.bookings.values()) {
      totalSeats += booking.seats;
    }

    return totalSeats;
  }

  // Calculate the remaining available seats.
  getAvailableSeats() {
    return this.totalCapacity - this.getBookedSeats();
  }

  // Generate a reference code that does not already exist.
  generateReferenceCode() {
    let refCode;

    do {
      refCode = `REF-${randomInt(36 ** 6)
        .toString(36)
        .toUpperCase()
        .padStart(6, '0')}`;
    } while (this.bookings.has(refCode));

    return refCode;
  }

  saveData() {
    let temporaryFile;

    try {
      const data = {
        eventName: this.eventName,
        totalCapacity: this.totalCapacity,
        bookings: Array.from(this.bookings.entries()),

        // Store ordinary data, not linked-list node references.
        waitlist: this.waitlist.toArray()
      };
      const serializedData = JSON.stringify(data, null, 2);
      temporaryFile = `${this.dataFile}.${randomUUID()}.tmp`;

      fs.writeFileSync(temporaryFile, serializedData, { flag: 'wx' });
      fs.renameSync(temporaryFile, this.dataFile);
    } catch (error) {
      if (temporaryFile && fs.existsSync(temporaryFile)) {
        try {
          fs.unlinkSync(temporaryFile);
        } catch (cleanupError) {
          console.error('Error removing temporary data file:', cleanupError.message);
        }
      }

      console.error('Error saving data to file:', error.message);
      throw error;
    }
  }

  loadData() {
    try {
      if (!fs.existsSync(this.dataFile)) {
        return;
      }

      const fileData = fs.readFileSync(this.dataFile, 'utf8');
      const parsed = JSON.parse(fileData);

      if (
        parsed === null ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed)
      ) {
        throw new Error('Saved data must be a JSON object.');
      }

      if (
        parsed.eventName !== undefined &&
        (typeof parsed.eventName !== 'string' || parsed.eventName.trim() === '')
      ) {
        throw new Error('Saved event name is invalid.');
      }

      if (
        parsed.totalCapacity !== undefined &&
        (!Number.isSafeInteger(parsed.totalCapacity) || parsed.totalCapacity <= 0)
      ) {
        throw new Error('Saved total capacity is invalid.');
      }

      const savedBookings = parsed.bookings === undefined
        ? []
        : parsed.bookings;
      const savedWaitlist = parsed.waitlist === undefined
        ? []
        : parsed.waitlist;

      if (!Array.isArray(savedBookings) || !Array.isArray(savedWaitlist)) {
        throw new Error('Saved bookings and waitlist must be arrays.');
      }

      const bookingReferences = new Set();
      for (const entry of savedBookings) {
        if (
          !Array.isArray(entry) ||
          entry.length !== 2 ||
          typeof entry[0] !== 'string' ||
          !/^REF-[A-Z0-9]{6}$/.test(entry[0]) ||
          bookingReferences.has(entry[0]) ||
          entry[1] === null ||
          typeof entry[1] !== 'object' ||
          Array.isArray(entry[1]) ||
          typeof entry[1].userName !== 'string' ||
          entry[1].userName.trim() === '' ||
          !Number.isSafeInteger(entry[1].seats) ||
          entry[1].seats <= 0
        ) {
          throw new Error('Saved booking data is invalid.');
        }

        bookingReferences.add(entry[0]);
      }

      for (const entry of savedWaitlist) {
        if (
          entry === null ||
          typeof entry !== 'object' ||
          Array.isArray(entry) ||
          typeof entry.userName !== 'string' ||
          entry.userName.trim() === '' ||
          !Number.isSafeInteger(entry.requestedSeats) ||
          entry.requestedSeats <= 0
        ) {
          throw new Error('Saved waitlist data is invalid.');
        }
      }

      const bookings = new Map(savedBookings);
      const bookedSeats = Array.from(bookings.values())
        .reduce((total, booking) => total + booking.seats, 0);
      const totalCapacity = parsed.totalCapacity ?? this.totalCapacity;

      if (bookedSeats > totalCapacity) {
        throw new Error('Saved bookings exceed the event capacity.');
      }

      this.eventName = parsed.eventName ?? this.eventName;
      this.totalCapacity = totalCapacity;
      this.bookings = bookings;

      // Supports existing array-based JSON data.
      // The saved attendees are reconstructed as linked-list nodes.
      this.waitlist = new WaitlistQueue(savedWaitlist);
    } catch (error) {
      console.error('Error loading data from file:', error.message);
    }
  }

  bookTicket(userName, requestedSeats) {
    if (typeof userName !== 'string' || userName.trim() === '') {
      return {
        success: false,
        message: 'A valid username is required.'
      };
    }

    if (
      typeof requestedSeats !== 'number' ||
      !Number.isSafeInteger(requestedSeats) ||
      requestedSeats <= 0
    ) {
      return {
        success: false,
        message: 'Requested seats must be a positive whole number.'
      };
    }

    userName = userName.trim();

    const availableSeats = this.getAvailableSeats();

    // Existing waitlisted attendees must not be bypassed.
    // Even if the new attendee requests fewer seats, they join the back.
    if (
      !this.waitlist.isEmpty() ||
      requestedSeats > availableSeats
    ) {
      const previousWaitlist = this.waitlist.toArray();
      this.waitlist.enqueue({
        userName,
        requestedSeats,
        timestamp: new Date().toISOString()
      });

      try {
        this.saveData();
      } catch {
        this.waitlist = new WaitlistQueue(previousWaitlist);
        return {
          success: false,
          message: 'Booking could not be saved. Please try again.',
          code: 'PERSISTENCE_FAILURE'
        };
      }

      return {
        success: false,
        message: `Event sold out or earlier attendees are waiting! ${userName} added to waitlist.`
      };
    }

    const refCode = this.generateReferenceCode();

    const booking = {
      userName,
      seats: requestedSeats,
      createdAt: new Date().toISOString()
    };

    this.bookings.set(refCode, booking);

    try {
      this.saveData();
    } catch {
      this.bookings.delete(refCode);
      return {
        success: false,
        message: 'Booking could not be saved. Please try again.',
        code: 'PERSISTENCE_FAILURE'
      };
    }

    return {
      success: true,
      referenceCode: refCode,
      booking
    };
  }

  getBooking(refCode) {
    return this.bookings.get(refCode) || null;
  }

  cancelTicket(refCode) {
    if (!this.bookings.has(refCode)) {
      return {
        success: false,
        message: 'Invalid reference code. Booking not found.'
      };
    }

    const cancelledBooking = this.bookings.get(refCode);
    const previousBookings = new Map(this.bookings);
    const previousWaitlist = this.waitlist.toArray();

    this.bookings.delete(refCode);

    let promotedUser = null;

    const availableSeats = this.getAvailableSeats();

    // Only the first attendee can be considered for promotion.
    // Later attendees cannot bypass the person at the front.
    const nextInLine = this.waitlist.peek();

    if (
      nextInLine !== null &&
      nextInLine.requestedSeats <= availableSeats
    ) {
      const promotedAttendee = this.waitlist.dequeue();

      const newRefCode = this.generateReferenceCode();

      const newBooking = {
        userName: promotedAttendee.userName,
        seats: promotedAttendee.requestedSeats,
        createdAt: new Date().toISOString()
      };

      this.bookings.set(newRefCode, newBooking);

      promotedUser = {
        referenceCode: newRefCode,
        booking: newBooking
      };
    }

    try {
      this.saveData();
    } catch {
      this.bookings = previousBookings;
      this.waitlist = new WaitlistQueue(previousWaitlist);
      return {
        success: false,
        message: 'Cancellation could not be saved. Please try again.',
        promotedUser: null,
        code: 'PERSISTENCE_FAILURE'
      };
    }

    return {
      success: true,
      message: `Successfully canceled booking for ${cancelledBooking.userName}. Seat capacity freed up.`,
      promotedUser
    };
  }
}

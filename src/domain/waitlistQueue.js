class QueueNode {
  constructor(value) {
    this.value = value;
    this.next = null;
  }
}

export class WaitlistQueue {
  constructor(items = []) {
    this.head = null;
    this.tail = null;
    this.length = 0;

    for (const item of items) {
      this.enqueue(item);
    }
  }

  enqueue(value) {
    const node = new QueueNode(value);
    if (this.tail === null) {
      this.head = node;
      this.tail = node;
    } else {
      this.tail.next = node;
      this.tail = node;
    }
    this.length++;
    return this.length;
  }

  dequeue() {
    if (this.head === null) {
      return null;
    }

    const value = this.head.value;
    this.head = this.head.next;
    this.length--;
    if (this.head === null) {
      this.tail = null;
    }
    return value;
  }

  peek() {
    return this.head === null ? null : this.head.value;
  }

  isEmpty() {
    return this.length === 0;
  }

  toArray() {
    const values = [];
    for (let node = this.head; node !== null; node = node.next) {
      values.push(node.value);
    }
    return values;
  }

  map(callback) {
    return this.toArray().map(callback);
  }

  forEach(callback) {
    this.toArray().forEach(callback);
  }

  [Symbol.iterator]() {
    return this.toArray()[Symbol.iterator]();
  }
}

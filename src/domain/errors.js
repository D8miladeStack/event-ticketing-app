export class DomainError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}

export function validationError(message) {
  return new DomainError('VALIDATION', message);
}

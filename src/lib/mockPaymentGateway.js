import { DomainError, validationError } from '../domain/errors.js';

export class MockPaymentGateway {
  async charge(paymentToken, amountCents) {
    if (
      typeof paymentToken !== 'string' ||
      !['tok_success', 'tok_declined'].includes(paymentToken)
    ) {
      throw validationError('paymentToken must be tok_success or tok_declined.');
    }
    if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
      throw new DomainError('INVALID_STATE', 'Payment amount is invalid.');
    }

    await Promise.resolve();
    if (paymentToken === 'tok_declined') {
      return { success: false, code: 'PAYMENT_DECLINED' };
    }
    return { success: true };
  }
}

export function createMockPaymentGateway() {
  return new MockPaymentGateway();
}

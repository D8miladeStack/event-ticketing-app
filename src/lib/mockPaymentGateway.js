import { DomainError, validationError } from '../domain/errors.js';

export class MockPaymentGateway {
  #refunds = new Map();
  #nextRefundFailure = null;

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

  async refund(paymentTokenOrReference, amountCents) {
    if (typeof paymentTokenOrReference !== 'string' || paymentTokenOrReference.trim() === '') {
      throw validationError('A refund idempotency key is required.');
    }
    if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
      throw new DomainError('INVALID_STATE', 'Refund amount is invalid.');
    }
    const existing = this.#refunds.get(paymentTokenOrReference);
    if (existing) {
      if (existing.amountCents !== amountCents) {
        throw new DomainError('PAYMENT_GATEWAY_ERROR', 'Refund idempotency key was reused with a different amount.');
      }
      return { ...existing.result };
    }
    await Promise.resolve();
    if (this.#nextRefundFailure) {
      const failure = this.#nextRefundFailure;
      this.#nextRefundFailure = null;
      return { success: false, code: failure };
    }
    const result = {
      success: true,
      refundId: `refund_${paymentTokenOrReference}`
    };
    this.#refunds.set(paymentTokenOrReference, { amountCents, result });
    return { ...result };
  }

  failNextRefund(code = 'REFUND_FAILED') {
    if (typeof code !== 'string' || code.trim() === '') {
      throw validationError('Refund failure code is required.');
    }
    this.#nextRefundFailure = code.trim();
  }
}

export function createMockPaymentGateway() {
  return new MockPaymentGateway();
}

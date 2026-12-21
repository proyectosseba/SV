import { BusinessEvent } from './BusinessEvent';

export class JournalPosted extends BusinessEvent<{ asientoId: string }> {
  constructor(asientoId: string, version: number = 1, correlationId?: string) {
    super(asientoId, { asientoId }, version, correlationId);
  }
}

export class JournalRejected extends BusinessEvent<{ asientoId: string; reason: string }> {
  constructor(asientoId: string, reason: string, version: number = 1, correlationId?: string) {
    super(asientoId, { asientoId, reason }, version, correlationId);
  }
}

export class JournalReversed extends BusinessEvent<{ asientoId: string; reversalAsientoId: string }> {
  constructor(asientoId: string, reversalAsientoId: string, version: number = 1, correlationId?: string) {
    super(asientoId, { asientoId, reversalAsientoId }, version, correlationId);
  }
}

export class PeriodClosed extends BusinessEvent<{ periodoId: string }> {
  constructor(periodoId: string, version: number = 1, correlationId?: string) {
    super(periodoId, { periodoId }, version, correlationId);
  }
}

export class PeriodReopened extends BusinessEvent<{ periodoId: string }> {
  constructor(periodoId: string, version: number = 1, correlationId?: string) {
    super(periodoId, { periodoId }, version, correlationId);
  }
}

export class BalanceCalculated extends BusinessEvent<{ periodoId: string }> {
  constructor(periodoId: string, version: number = 1, correlationId?: string) {
    super(periodoId, { periodoId }, version, correlationId);
  }
}

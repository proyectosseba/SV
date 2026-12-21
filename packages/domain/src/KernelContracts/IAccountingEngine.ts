import { AsientoContable } from '../Aggregates/AsientoContable';
import { AccountingContext } from './AccountingContext';
import { PostingResult } from './PostingResult';
import { PeriodoId } from '../Ids/PeriodoId';
import { AsientoId } from '../Ids/AsientoId';
import { Result } from '@sv/shared';

export interface IAccountingEngine {
  registrarAsiento(asiento: AsientoContable, context: AccountingContext): Promise<Result<PostingResult>>;
  validarAsiento(asiento: AsientoContable, context: AccountingContext): Promise<Result<void>>;
  contabilizar(asientoId: AsientoId, context: AccountingContext): Promise<Result<PostingResult>>;
  reversar(asientoId: AsientoId, context: AccountingContext): Promise<Result<PostingResult>>;
  cerrarPeriodo(periodoId: PeriodoId, context: AccountingContext): Promise<Result<void>>;
  reabrirPeriodo(periodoId: PeriodoId, context: AccountingContext): Promise<Result<void>>;
  recalcularSaldo(periodoId: PeriodoId, context: AccountingContext): Promise<Result<void>>;
}

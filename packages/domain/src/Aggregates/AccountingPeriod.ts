import { AggregateRoot } from '../Core/AggregateRoot';
import { PeriodoId } from '../Ids/PeriodoId';
import { TenantId } from '../Ids/TenantId';
import { EjercicioContable } from '../ValueObjects/EjercicioContable';
import { PeriodoEstado } from '../Enums/PeriodoEstado';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { Result } from '@sv/shared';

interface AccountingPeriodProps {
  fechaInicio: Date;
  fechaFin: Date;
  estado: PeriodoEstado;
  ejercicioFiscal: EjercicioContable;
  tenantId: TenantId;
}

export class AccountingPeriod extends AggregateRoot<PeriodoId> {
  private _props: AccountingPeriodProps;

  private constructor(id: PeriodoId, props: AccountingPeriodProps, audit: AuditMetadata) {
    super(id);
    this._props = props;
    this._audit = audit;
  }

  get props(): AccountingPeriodProps { return this._props; }

  public static create(id: PeriodoId, props: AccountingPeriodProps, audit: AuditMetadata): Result<AccountingPeriod> {
    return Result.ok<AccountingPeriod>(new AccountingPeriod(id, props, audit));
  }
}

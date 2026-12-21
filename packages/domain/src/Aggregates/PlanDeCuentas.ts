import { AggregateRoot } from '../Core/AggregateRoot';
import { PlanCuentaId } from '../Ids/PlanCuentaId';
import { EmpresaId } from '../Ids/EmpresaId';
import { AccountingStandard } from '../Enums/AccountingStandard';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { PlanCreado } from '../Events/PlanCreado';
import { Result } from '@sv/shared';

interface PlanProps {
  empresaId: EmpresaId;
  standard: AccountingStandard;
  activo: boolean;
}

export class PlanDeCuentas extends AggregateRoot<PlanCuentaId> {
  private _props: PlanProps;

  private constructor(id: PlanCuentaId, props: PlanProps, audit: AuditMetadata) {
    super(id);
    this._props = props;
    this._audit = audit;
  }

  get props(): PlanProps { return this._props; }

  public static create(id: PlanCuentaId, props: PlanProps, audit: AuditMetadata): Result<PlanDeCuentas> {
    const plan = new PlanDeCuentas(id, props, audit);
    plan.addDomainEvent(new PlanCreado(id, props.empresaId));
    return Result.ok<PlanDeCuentas>(plan);
  }
}

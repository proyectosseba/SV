import { ValidationContext } from '../Validation/ValidationContext';
import { AsientoContable, Empresa, Tenant, AccountingPeriod, PlanDeCuentas, CuentaContable, Currency } from '@sv/domain';

export class InMemoryValidationContext implements ValidationContext {
  constructor(
    public readonly asiento: AsientoContable,
    public readonly empresa: Empresa,
    public readonly tenant: Tenant,
    public readonly periodo: AccountingPeriod,
    public readonly planDeCuentas: PlanDeCuentas,
    public readonly cuentas: Map<string, CuentaContable>,
    public readonly monedas: Map<string, Currency>
  ) {}
}

import { 
  AsientoContable, 
  Empresa, 
  Tenant, 
  AccountingPeriod, 
  CuentaContable, 
  PlanDeCuentas,
  Currency
} from '@sv/domain';

export interface ValidationContext {
  readonly asiento: AsientoContable;
  readonly empresa: Empresa;
  readonly tenant: Tenant;
  readonly periodo: AccountingPeriod;
  readonly planDeCuentas: PlanDeCuentas;
  readonly cuentas: ReadonlyMap<string, CuentaContable>;
  readonly monedas: ReadonlyMap<string, Currency>;
}

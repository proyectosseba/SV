import { PlanDeCuentas } from '../Aggregates/PlanDeCuentas';

export class PlanCuentaPolicy {
  public static puedeActivar(plan: PlanDeCuentas): boolean {
    return !plan.props.activo;
  }
}

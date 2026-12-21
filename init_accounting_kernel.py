import os
import json

root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\accounting-kernel'
os.makedirs(root, exist_ok=True)

def write_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(full_path), exist_ok=True)
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content.strip() + '\n')

# package.json
package_json = {
  "name": "@sv/accounting-kernel",
  "version": "1.0.0",
  "main": "src/index.ts",
  "scripts": {
    "build": "tsc",
    "test": "jest"
  },
  "dependencies": {
    "@sv/domain": "*",
    "@sv/shared": "*"
  },
  "devDependencies": {
    "typescript": "^5.0.0",
    "jest": "^29.5.0",
    "ts-jest": "^29.1.0",
    "@types/jest": "^29.5.0"
  }
}
write_file('package.json', json.dumps(package_json, indent=2))

# tsconfig.json
write_file('tsconfig.json', r"""
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "./dist",
    "rootDir": "./src"
  },
  "include": ["src/**/*"]
}
""")

# jest.config.js
write_file('jest.config.js', r"""
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  moduleNameMapper: {
    '^@sv/domain$': '<rootDir>/../domain/src',
    '^@sv/shared$': '<rootDir>/../shared/src'
  },
  testMatch: ['**/tests/**/*.spec.ts']
};
""")

# ----------------- SRC: CORE -----------------
write_file('src/Validation/ValidationContext.ts', r"""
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
""")

write_file('src/Validation/Rules/IAccountingRule.ts', r"""
import { Result } from '@sv/shared';
import { ValidationContext } from '../ValidationContext';

export interface IAccountingRule {
  validate(context: ValidationContext): Result<void>;
}
""")

write_file('src/Validation/AccountingValidationPipeline.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './Rules/IAccountingRule';
import { ValidationContext } from './ValidationContext';

export class AccountingValidationPipeline {
  private readonly _rules: IAccountingRule[];

  constructor(rules: IAccountingRule[]) {
    this._rules = rules;
  }

  public validate(context: ValidationContext): Result<void> {
    for (const rule of this._rules) {
      const result = rule.validate(context);
      if (result.isFailure) {
        return Result.fail<void>(result.error as string);
      }
    }
    return Result.ok<void>();
  }
}
""")

# ----------------- SRC: RULES -----------------
write_file('src/Validation/Rules/DebeIgualHaberRule.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class DebeIgualHaberRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    let totalDebe = 0;
    let totalHaber = 0;

    for (const mov of context.asiento.movimientos) {
      totalDebe += mov.props.debe.amount.getAmount();
      totalHaber += mov.props.haber.amount.getAmount();
    }

    if (totalDebe !== totalHaber) {
      return Result.fail<void>('El asiento esta descuadrado: DEBE != HABER');
    }
    return Result.ok<void>();
  }
}
""")

write_file('src/Validation/Rules/PeriodoAbiertoRule.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';
import { PeriodoEstado } from '@sv/domain';

export class PeriodoAbiertoRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    if (context.periodo.props.estado !== PeriodoEstado.OPEN && context.periodo.props.estado !== PeriodoEstado.REOPENED) {
      return Result.fail<void>('El periodo contable no se encuentra abierto');
    }
    return Result.ok<void>();
  }
}
""")

write_file('src/Validation/Rules/EmpresaActivaRule.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';
import { EstadoEmpresa } from '@sv/domain';

export class EmpresaActivaRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    if (context.empresa.estado !== EstadoEmpresa.ACTIVA) {
      return Result.fail<void>('La empresa se encuentra suspendida o inactiva');
    }
    return Result.ok<void>();
  }
}
""")

write_file('src/Validation/Rules/TenantActivoRule.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class TenantActivoRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    if (!context.tenant.activo) {
      return Result.fail<void>('El tenant no permite operar, se encuentra inactivo');
    }
    return Result.ok<void>();
  }
}
""")

write_file('src/Validation/Rules/CuentaExisteRule.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class CuentaExisteRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    for (const mov of context.asiento.movimientos) {
      if (!context.cuentas.has(mov.props.cuentaId.value)) {
        return Result.fail<void>(`La cuenta contable ${mov.props.cuentaId.value} no existe en el plan de cuentas`);
      }
    }
    return Result.ok<void>();
  }
}
""")

write_file('src/Validation/Rules/CuentaActivaRule.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';
import { EstadoCuenta } from '@sv/domain';

export class CuentaActivaRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    for (const mov of context.asiento.movimientos) {
      const cuenta = context.cuentas.get(mov.props.cuentaId.value);
      if (cuenta && cuenta.props.estado !== EstadoCuenta.ACTIVA) {
        return Result.fail<void>(`La cuenta contable ${cuenta.props.codigo.value} está inactiva`);
      }
    }
    return Result.ok<void>();
  }
}
""")

write_file('src/Validation/Rules/CuentaImputableRule.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class CuentaImputableRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    for (const mov of context.asiento.movimientos) {
      const cuenta = context.cuentas.get(mov.props.cuentaId.value);
      if (cuenta && !cuenta.props.esImputable) {
        return Result.fail<void>(`La cuenta ${cuenta.props.codigo.value} es padre o no es imputable`);
      }
    }
    return Result.ok<void>();
  }
}
""")

write_file('src/Validation/Rules/CentroCostoRule.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class CentroCostoRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    for (const mov of context.asiento.movimientos) {
      const cuenta = context.cuentas.get(mov.props.cuentaId.value);
      if (cuenta && cuenta.props.centroCostoObligatorio && !mov.props.centroCostoId) {
        return Result.fail<void>(`La cuenta ${cuenta.props.codigo.value} requiere Centro de Costo de forma obligatoria`);
      }
    }
    return Result.ok<void>();
  }
}
""")

write_file('src/Validation/Rules/MonedaValidaRule.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class MonedaValidaRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    for (const mov of context.asiento.movimientos) {
      const cuenta = context.cuentas.get(mov.props.cuentaId.value);
      if (cuenta && cuenta.props.monedaBase !== mov.props.currencyCode.value && !cuenta.props.aceptaMonedaExtranjera) {
        return Result.fail<void>(`La cuenta ${cuenta.props.codigo.value} no acepta moneda extranjera`);
      }
      if (!context.monedas.has(mov.props.currencyCode.value)) {
        return Result.fail<void>(`La moneda ${mov.props.currencyCode.value} no es válida en el sistema`);
      }
    }
    return Result.ok<void>();
  }
}
""")

write_file('src/Validation/Rules/MovimientoValidoRule.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class MovimientoValidoRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    for (const mov of context.asiento.movimientos) {
      const d = mov.props.debe.amount.getAmount();
      const h = mov.props.haber.amount.getAmount();
      
      if (d < 0 || h < 0) return Result.fail<void>('El monto del movimiento no puede ser negativo');
      if (d === 0 && h === 0) return Result.fail<void>('El movimiento debe tener un valor en el Debe o en el Haber');
      if (d > 0 && h > 0) return Result.fail<void>('Un mismo movimiento no puede tener valor en el Debe y el Haber simultáneamente');
      if (!mov.props.glosa.value || mov.props.glosa.value.trim().length === 0) return Result.fail<void>('La glosa del movimiento es obligatoria');
    }
    return Result.ok<void>();
  }
}
""")

write_file('src/Validation/Rules/NumeroAsientoRule.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class NumeroAsientoRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    // This assumes AsientoContable has a getter for numero or it is passed differently.
    // For now we check context validity
    if (!context.asiento) return Result.fail<void>('El asiento no puede estar vacío');
    return Result.ok<void>();
  }
}
""")

write_file('src/Validation/Rules/CorrelativoRule.ts', r"""
import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class CorrelativoRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    // Validaríamos que el correlativo no se duplique en base al Context, 
    // pero como el Pipeline actual no inyecta Repositories que chequen DB,
    // asumimos que el Command Handler o el Motor le inyectó un ID válido.
    if (!context.asiento.id) return Result.fail<void>('El asiento debe poseer un correlativo válido generado por el Kernel');
    return Result.ok<void>();
  }
}
""")

# ----------------- SRC: INFRASTRUCTURE -----------------
write_file('src/Infrastructure/InMemoryValidationContext.ts', r"""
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
""")

write_file('src/index.ts', r"""
export * from './Validation/ValidationContext';
export * from './Validation/AccountingValidationPipeline';
export * from './Validation/Rules/IAccountingRule';
export * from './Validation/Rules/DebeIgualHaberRule';
export * from './Validation/Rules/PeriodoAbiertoRule';
export * from './Validation/Rules/EmpresaActivaRule';
export * from './Validation/Rules/TenantActivoRule';
export * from './Validation/Rules/CuentaExisteRule';
export * from './Validation/Rules/CuentaActivaRule';
export * from './Validation/Rules/CuentaImputableRule';
export * from './Validation/Rules/CentroCostoRule';
export * from './Validation/Rules/MonedaValidaRule';
export * from './Validation/Rules/MovimientoValidoRule';
export * from './Validation/Rules/NumeroAsientoRule';
export * from './Validation/Rules/CorrelativoRule';
export * from './Infrastructure/InMemoryValidationContext';
""")

print("Init Accounting Kernel and Rules generated.")

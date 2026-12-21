import os

root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\domain\src'

def write_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(full_path), exist_ok=True)
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content.strip() + '\n')

# ----------------- FASE 12: POLICIES -----------------
write_file('Policies/PlanCuentaPolicy.ts', r"""
import { PlanDeCuentas } from '../Aggregates/PlanDeCuentas';

export class PlanCuentaPolicy {
  public static puedeActivar(plan: PlanDeCuentas): boolean {
    return !plan.props.activo;
  }
}
""")

write_file('Policies/JerarquiaPolicy.ts', r"""
import { CuentaContable } from '../Aggregates/CuentaContable';
import { TipoCuenta } from '../Enums/TipoCuenta';

export class JerarquiaPolicy {
  public static isValidPadre(hija: CuentaContable, padre: CuentaContable): boolean {
    if (padre.props.tipo === TipoCuenta.AUXILIAR) return false;
    return true;
  }
}
""")

write_file('Policies/CuentaPolicy.ts', r"""
import { CuentaContable } from '../Aggregates/CuentaContable';

export class CuentaPolicy {
  public static puedeRecibirAsientos(cuenta: CuentaContable): boolean {
    return cuenta.props.esImputable && cuenta.props.restricciones.aceptaDocumento;
  }
}
""")

write_file('Policies/PeriodoPolicy.ts', r"""
import { PeriodoContable } from '../Aggregates/PeriodoContable';
import { EstadoPeriodo } from '../Enums/EstadoPeriodo';

export class PeriodoPolicy {
  public static puedeCerrar(periodo: PeriodoContable): boolean {
    return periodo.estado === EstadoPeriodo.ABIERTO;
  }
}
""")

# ----------------- FASE 13: FACTORIES -----------------
write_file('Factories/PlanCuentaFactory.ts', r"""
import { Factory } from '../Core/Factory';
import { PlanDeCuentas } from '../Aggregates/PlanDeCuentas';
import { Result } from '@sv/shared';
// Placeholder for full factory logic
export class PlanCuentaFactory {
  // create logic using Result pattern
}
""")

write_file('Factories/CuentaFactory.ts', r"""
import { Factory } from '../Core/Factory';
import { CuentaContable } from '../Aggregates/CuentaContable';
import { Result } from '@sv/shared';
// Placeholder for full factory logic
export class CuentaFactory {
  // create logic using Result pattern
}
""")

write_file('Factories/AsientoFactory.ts', r"""
import { Factory } from '../Core/Factory';
import { AsientoContable } from '../Aggregates/AsientoContable';
import { Result } from '@sv/shared';
// Placeholder for full factory logic
export class AsientoFactory {
  // create logic using Result pattern
}
""")

write_file('Factories/ComprobanteFactory.ts', r"""
import { Factory } from '../Core/Factory';
import { ComprobanteContable } from '../Aggregates/ComprobanteContable';
import { Result } from '@sv/shared';
// Placeholder for full factory logic
export class ComprobanteFactory {
  // create logic using Result pattern
}
""")

# Re-write index.ts to include the new elements
write_file('index.ts', r"""
// Export all domain elements
export * from './Core/Entity';
export * from './Core/AggregateRoot';
export * from './Core/ValueObject';
export * from './Core/DomainEvent';
export * from './Core/DomainError';
export * from './Core/Repository';
export * from './Core/Specification';
export * from './Core/DomainService';
export * from './Core/Factory';

// Primitives & Types
export * from './Primitives/DomainId';
export * from './Primitives/AuditId';
export * from './Primitives/CorrelationId';
export * from './Primitives/FechaContable';
export * from './Primitives/Percentage';
export * from './Primitives/Version';
export * from './ValueObjects/AuditMetadata';

// Ids
export * from './Ids/TenantId';
export * from './Ids/EmpresaId';
export * from './Ids/PeriodoId';
export * from './Ids/UsuarioId';
export * from './Ids/PlanCuentaId';
export * from './Ids/CuentaId';
export * from './Ids/AsientoId';
export * from './Ids/ComprobanteId';

// Accounting Value Objects
export * from './ValueObjects/CodigoCuenta';
export * from './ValueObjects/NumeroAsiento';
export * from './ValueObjects/Glosa';
export * from './ValueObjects/Debe';
export * from './ValueObjects/Haber';
export * from './ValueObjects/Saldo';
export * from './ValueObjects/CurrencyCode';
export * from './ValueObjects/PeriodoFiscal';
export * from './ValueObjects/EjercicioContable';
export * from './ValueObjects/TipoCambio';
export * from './ValueObjects/Correlativo';
export * from './ValueObjects/Secuencia';

// Value Objects (Core)
export * from './ValueObjects/RUT';
export * from './ValueObjects/Email';
export * from './ValueObjects/NombreEmpresa';
export * from './ValueObjects/NombrePersona';

// Enums
export * from './Enums/AccountingStandard';
export * from './Enums/ClasificacionCuenta';
export * from './Enums/TipoCuenta';
export * from './Enums/NaturalezaCuenta';
export * from './Enums/EstadoCuenta';
export * from './Enums/OrigenMovimiento';
export * from './Enums/TipoSaldo';
export * from './Enums/TipoDocumentoContable';
export * from './Enums/TipoAsiento';

// Aggregates
export * from './Aggregates/Tenant';
export * from './Aggregates/Empresa';
export * from './Aggregates/PeriodoContable';
export * from './Aggregates/Usuario';
export * from './Aggregates/PlanDeCuentas';
export * from './Aggregates/CuentaContable';
export * from './Aggregates/AsientoContable';
export * from './Aggregates/ComprobanteContable';

// Errors
export * from './Errors/DomainErrors';

// CQRS
export * from './CQRS/ICommand';
export * from './CQRS/IQuery';

// Kernel
export * from './KernelContracts/IAccountingKernel';
""")

print("Accounting Generator Part 3 executed.")

import os

root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\domain\src'

def write_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(full_path), exist_ok=True)
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content.strip() + '\n')

# ----------------- FASE 1 & 2: UPDATE AGGREGATES -----------------
write_file('Aggregates/AsientoContable.ts', r"""
import { AggregateRoot } from '../Core/AggregateRoot';
import { AsientoId } from '../Ids/AsientoId';
import { MovimientoContable } from '../Entities/MovimientoContable';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { Result } from '@sv/shared';

export class AsientoContable extends AggregateRoot<AsientoId> {
  private _movimientos: MovimientoContable[] = [];

  private constructor(id: AsientoId, audit: AuditMetadata) {
    super(id);
    this._audit = audit;
  }

  get movimientos(): MovimientoContable[] { return this._movimientos; }

  public static create(id: AsientoId, audit: AuditMetadata): Result<AsientoContable> {
    return Result.ok<AsientoContable>(new AsientoContable(id, audit));
  }

  public addMovimiento(movimiento: MovimientoContable): void {
    this._movimientos.push(movimiento);
  }
}
""")

write_file('Aggregates/CuentaContable.ts', r"""
import { AggregateRoot } from '../Core/AggregateRoot';
import { CuentaId } from '../Ids/CuentaId';
import { PlanCuentaId } from '../Ids/PlanCuentaId';
import { CodigoCuenta } from '../ValueObjects/CodigoCuenta';
import { NombreBase } from '../ValueObjects/NombreBase';
import { NaturalezaCuenta } from '../Enums/NaturalezaCuenta';
import { NormalBalance } from '../Enums/NormalBalance';
import { ClasificacionCuenta } from '../Enums/ClasificacionCuenta';
import { TipoCuenta } from '../Enums/TipoCuenta';
import { EstadoCuenta } from '../Enums/EstadoCuenta';
import { AccountingStandard } from '../Enums/AccountingStandard';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { CuentaCreada } from '../Events/CuentaCreada';
import { Result } from '@sv/shared';

class NombreCuenta extends NombreBase {
  private constructor(value: string) { super({ value }); }
  public static create(value: string): Result<NombreCuenta> {
    const valid = this.validate(value, 200);
    if (valid.isFailure) return Result.fail<NombreCuenta>(valid.error as string);
    return Result.ok<NombreCuenta>(new NombreCuenta(valid.getValue()));
  }
}

interface RestriccionesAvanzadas {
  permiteManual: boolean;
  permiteAutomatico: boolean;
  esCuentaSistema: boolean;
  esCuentaControl: boolean;
  esCuentaTemporal: boolean;
  esCuentaCierre: boolean;
  esCuentaResultado: boolean;
  esCuentaBalance: boolean;
  esConciliable: boolean;
  permiteAjustes: boolean;
  permiteReversion: boolean;
}

interface CuentaProps {
  planId: PlanCuentaId;
  codigo: CodigoCuenta;
  nombre: NombreCuenta;
  descripcion: string;
  naturaleza: NaturalezaCuenta;
  normalBalance: NormalBalance;
  clasificacion: ClasificacionCuenta;
  tipo: TipoCuenta;
  nivel: number;
  cuentaPadre: CuentaId | null;
  esImputable: boolean;
  permiteSaldo: boolean;
  estado: EstadoCuenta;
  monedaBase: string;
  standard: AccountingStandard;
  restriccionesAvanzadas: RestriccionesAvanzadas;
}

export class CuentaContable extends AggregateRoot<CuentaId> {
  private _props: CuentaProps;

  private constructor(id: CuentaId, props: CuentaProps, audit: AuditMetadata) {
    super(id);
    this._props = props;
    this._audit = audit;
  }

  get props(): CuentaProps { return this._props; }

  public static create(id: CuentaId, props: CuentaProps, audit: AuditMetadata): Result<CuentaContable> {
    const cuenta = new CuentaContable(id, props, audit);
    cuenta.addDomainEvent(new CuentaCreada(id, props.planId));
    return Result.ok<CuentaContable>(cuenta);
  }
}
""")

# ----------------- FASE 9: NEW DOMAIN EVENTS -----------------
write_file('Events/MovimientoContableCreado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { MovimientoId } from '../Ids/MovimientoId';
import { AsientoId } from '../Ids/AsientoId';

export class MovimientoContableCreado extends BusinessEvent {
  constructor(public readonly movimientoId: MovimientoId, public readonly asientoId: AsientoId) {
    super('MovimientoContableCreado');
  }
}
""")

write_file('Events/PlanVersionCreada.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { PlanVersionId } from '../Entities/PlanVersion';
import { PlanCuentaId } from '../Ids/PlanCuentaId';

export class PlanVersionCreada extends BusinessEvent {
  constructor(public readonly versionId: PlanVersionId, public readonly planId: PlanCuentaId) {
    super('PlanVersionCreada');
  }
}
""")

write_file('Events/PeriodoContableBloqueado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { PeriodoId } from '../Ids/PeriodoId';

export class PeriodoContableBloqueado extends BusinessEvent {
  constructor(public readonly periodoId: PeriodoId) {
    super('PeriodoContableBloqueado');
  }
}
""")

write_file('Events/PeriodoContableReabierto.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { PeriodoId } from '../Ids/PeriodoId';

export class PeriodoContableReabierto extends BusinessEvent {
  constructor(public readonly periodoId: PeriodoId) {
    super('PeriodoContableReabierto');
  }
}
""")

# ----------------- FASE 10: SPECIFICATIONS -----------------
write_file('Specifications/CuentaPuedeRecibirMovimientoSpecification.ts', r"""
import { Specification } from '../Core/Specification';
import { CuentaContable } from '../Aggregates/CuentaContable';
import { EstadoCuenta } from '../Enums/EstadoCuenta';

export class CuentaPuedeRecibirMovimientoSpecification implements Specification<CuentaContable> {
  isSatisfiedBy(candidate: CuentaContable): boolean {
    return candidate.props.estado === EstadoCuenta.ACTIVA && candidate.props.esImputable;
  }
}
""")

write_file('Specifications/CuentaConciliableSpecification.ts', r"""
import { Specification } from '../Core/Specification';
import { CuentaContable } from '../Aggregates/CuentaContable';

export class CuentaConciliableSpecification implements Specification<CuentaContable> {
  isSatisfiedBy(candidate: CuentaContable): boolean {
    return candidate.props.restriccionesAvanzadas.esConciliable;
  }
}
""")

write_file('Specifications/CuentaTemporalSpecification.ts', r"""
import { Specification } from '../Core/Specification';
import { CuentaContable } from '../Aggregates/CuentaContable';

export class CuentaTemporalSpecification implements Specification<CuentaContable> {
  isSatisfiedBy(candidate: CuentaContable): boolean {
    return candidate.props.restriccionesAvanzadas.esCuentaTemporal;
  }
}
""")

write_file('Specifications/CuentaResultadoSpecification.ts', r"""
import { Specification } from '../Core/Specification';
import { CuentaContable } from '../Aggregates/CuentaContable';

export class CuentaResultadoSpecification implements Specification<CuentaContable> {
  isSatisfiedBy(candidate: CuentaContable): boolean {
    return candidate.props.restriccionesAvanzadas.esCuentaResultado;
  }
}
""")

write_file('Specifications/PeriodoDisponibleSpecification.ts', r"""
import { Specification } from '../Core/Specification';
import { AccountingPeriod } from '../Aggregates/AccountingPeriod';
import { PeriodoEstado } from '../Enums/PeriodoEstado';

export class PeriodoDisponibleSpecification implements Specification<AccountingPeriod> {
  isSatisfiedBy(candidate: AccountingPeriod): boolean {
    return candidate.props.estado === PeriodoEstado.OPEN || candidate.props.estado === PeriodoEstado.REOPENED;
  }
}
""")

# ----------------- FASE 11: POLICIES -----------------
write_file('Policies/PostingPolicy.ts', r"""
export class PostingPolicy {
  // Domain rules for posting an entry
}
""")
write_file('Policies/BalancePolicy.ts', r"""
export class BalancePolicy {
  // Domain rules for balances
}
""")
write_file('Policies/JournalPolicy.ts', r"""
export class JournalPolicy {
  // Domain rules for journaling
}
""")
write_file('Policies/LedgerPolicy.ts', r"""
export class LedgerPolicy {
  // Domain rules for ledger manipulation
}
""")
write_file('Policies/VersionPolicy.ts', r"""
export class VersionPolicy {
  // Domain rules for chart versioning
}
""")

# ----------------- FASE 12: FACTORIES -----------------
write_file('Factories/MovimientoFactory.ts', r"""
import { Factory } from '../Core/Factory';
import { MovimientoContable } from '../Entities/MovimientoContable';
import { Result } from '@sv/shared';

export class MovimientoFactory {
  // Logic
}
""")
write_file('Factories/PostingContextFactory.ts', r"""
export class PostingContextFactory {}
""")
write_file('Factories/PlanVersionFactory.ts', r"""
export class PlanVersionFactory {}
""")
write_file('Factories/AccountingPeriodFactory.ts', r"""
export class AccountingPeriodFactory {}
""")

# ----------------- FASE 13: REPOSITORY INTERFACES -----------------
write_file('Repositories/IMovimientoRepository.ts', r"""
import { MovimientoContable } from '../Entities/MovimientoContable';
import { MovimientoId } from '../Ids/MovimientoId';
import { Repository } from '../Core/Repository';

export interface IMovimientoRepository extends Repository<MovimientoContable> {
  findById(id: MovimientoId): Promise<MovimientoContable | null>;
}
""")
write_file('Repositories/IJournalRepository.ts', r"""
export interface IJournalRepository {}
""")
write_file('Repositories/ILedgerRepository.ts', r"""
export interface ILedgerRepository {}
""")
write_file('Repositories/IBalanceRepository.ts', r"""
export interface IBalanceRepository {}
""")

# ----------------- FASE 14 & 8: KERNEL CONTRACTS -----------------
write_file('KernelContracts/IAccountingKernel.ts', r"""
export interface IAccountingKernel {}
export interface IJournalEngine {}
export interface ILedgerEngine {}
export interface IBalanceEngine {}
export interface IPostingEngine {}
export interface IValidationEngine {}
export interface IClosingEngine {}
export interface IReversalEngine {}

// Ledger Contracts (Fase 8)
export interface IJournal {}
export interface ILedger {}
export interface IBalance {}
export interface IPostingContext {}
export interface IPostingResult {}
""")

# RE-WRITE INDEX.TS to include everything new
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
export * from './Ids/MovimientoId';
export * from './Ids/CentroCostoId';
export * from './Ids/CentroUtilidadId';
export * from './Aggregates/Currency';
export * from './Entities/PlanVersion';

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
export * from './Enums/BalanceSide';
export * from './Enums/NormalBalance';
export * from './Enums/PeriodoEstado';
export * from './Enums/PlanVersionEstado';
export * from './Enums/MovimientoEstado';

// Entities
export * from './Entities/MovimientoContable';

// Aggregates
export * from './Aggregates/Tenant';
export * from './Aggregates/Empresa';
export * from './Aggregates/PeriodoContable';
export * from './Aggregates/AccountingPeriod';
export * from './Aggregates/Usuario';
export * from './Aggregates/PlanDeCuentas';
export * from './Aggregates/CuentaContable';
export * from './Aggregates/AsientoContable';
export * from './Aggregates/ComprobanteContable';
export * from './Aggregates/Currency';

// Errors
export * from './Errors/DomainErrors';

// CQRS
export * from './CQRS/ICommand';
export * from './CQRS/IQuery';

// Kernel
export * from './KernelContracts/IAccountingKernel';
""")

print("Refinement Part 2 generated.")

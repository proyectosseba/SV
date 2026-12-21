import os

root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\domain\src'

def write_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(full_path), exist_ok=True)
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content.strip() + '\n')

# ----------------- FASE 10: DOMAIN EVENTS -----------------
write_file('Events/PlanCreado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { PlanCuentaId } from '../Ids/PlanCuentaId';
import { EmpresaId } from '../Ids/EmpresaId';

export class PlanCreado extends BusinessEvent {
  constructor(public readonly planId: PlanCuentaId, public readonly empresaId: EmpresaId) {
    super('PlanCreado');
  }
}
""")

write_file('Events/CuentaCreada.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { CuentaId } from '../Ids/CuentaId';
import { PlanCuentaId } from '../Ids/PlanCuentaId';

export class CuentaCreada extends BusinessEvent {
  constructor(public readonly cuentaId: CuentaId, public readonly planId: PlanCuentaId) {
    super('CuentaCreada');
  }
}
""")

write_file('Events/CuentaActivada.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { CuentaId } from '../Ids/CuentaId';

export class CuentaActivada extends BusinessEvent {
  constructor(public readonly cuentaId: CuentaId) {
    super('CuentaActivada');
  }
}
""")

write_file('Events/CuentaDesactivada.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { CuentaId } from '../Ids/CuentaId';

export class CuentaDesactivada extends BusinessEvent {
  constructor(public readonly cuentaId: CuentaId) {
    super('CuentaDesactivada');
  }
}
""")

# ----------------- FASE 2, 3, 8, 9: AGGREGATE ROOTS -----------------
write_file('Aggregates/CuentaContable.ts', r"""
import { AggregateRoot } from '../Core/AggregateRoot';
import { CuentaId } from '../Ids/CuentaId';
import { PlanCuentaId } from '../Ids/PlanCuentaId';
import { CodigoCuenta } from '../ValueObjects/CodigoCuenta';
import { NombreBase } from '../ValueObjects/NombreBase';
import { NaturalezaCuenta } from '../Enums/NaturalezaCuenta';
import { ClasificacionCuenta } from '../Enums/ClasificacionCuenta';
import { TipoCuenta } from '../Enums/TipoCuenta';
import { EstadoCuenta } from '../Enums/EstadoCuenta';
import { AccountingStandard } from '../Enums/AccountingStandard';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { CuentaCreada } from '../Events/CuentaCreada';
import { Result } from '@sv/shared';

// For simplicity in NombreBase inheritance
class NombreCuenta extends NombreBase {
  private constructor(value: string) { super({ value }); }
  public static create(value: string): Result<NombreCuenta> {
    const valid = this.validate(value, 200);
    if (valid.isFailure) return Result.fail<NombreCuenta>(valid.error as string);
    return Result.ok<NombreCuenta>(new NombreCuenta(valid.getValue()));
  }
}

interface RestriccionesFuncionales {
  aceptaIVA: boolean;
  aceptaCentroCosto: boolean;
  aceptaCentroUtilidad: boolean;
  aceptaDocumento: boolean;
  aceptaConciliacion: boolean;
  aceptaActivoFijo: boolean;
  aceptaRemuneraciones: boolean;
  aceptaTributario: boolean;
  aceptaPresupuesto: boolean;
  aceptaMultimoneda: boolean;
}

interface CuentaProps {
  planId: PlanCuentaId;
  codigo: CodigoCuenta;
  nombre: NombreCuenta;
  descripcion: string;
  naturaleza: NaturalezaCuenta;
  clasificacion: ClasificacionCuenta;
  tipo: TipoCuenta;
  nivel: number;
  cuentaPadre: CuentaId | null; // Supports Materialized Path or Adjacency List
  esImputable: boolean;
  permiteSaldo: boolean;
  estado: EstadoCuenta;
  centroCostoObligatorio: boolean;
  centroUtilidadObligatorio: boolean;
  monedaBase: string; // Should be CurrencyCode, simplified
  aceptaMonedaExtranjera: boolean;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  standard: AccountingStandard;
  restricciones: RestriccionesFuncionales;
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

write_file('Aggregates/PlanDeCuentas.ts', r"""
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
""")

write_file('Aggregates/AsientoContable.ts', r"""
import { AggregateRoot } from '../Core/AggregateRoot';
import { AsientoId } from '../Ids/AsientoId';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { Result } from '@sv/shared';

export class AsientoContable extends AggregateRoot<AsientoId> {
  private constructor(id: AsientoId, audit: AuditMetadata) {
    super(id);
    this._audit = audit;
  }

  public static create(id: AsientoId, audit: AuditMetadata): Result<AsientoContable> {
    return Result.ok<AsientoContable>(new AsientoContable(id, audit));
  }
}
""")

write_file('Aggregates/ComprobanteContable.ts', r"""
import { AggregateRoot } from '../Core/AggregateRoot';
import { ComprobanteId } from '../Ids/ComprobanteId';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { Result } from '@sv/shared';

export class ComprobanteContable extends AggregateRoot<ComprobanteId> {
  private constructor(id: ComprobanteId, audit: AuditMetadata) {
    super(id);
    this._audit = audit;
  }

  public static create(id: ComprobanteId, audit: AuditMetadata): Result<ComprobanteContable> {
    return Result.ok<ComprobanteContable>(new ComprobanteContable(id, audit));
  }
}
""")

# ----------------- FASE 11: SPECIFICATIONS -----------------
write_file('Specifications/CuentaActivaSpecification.ts', r"""
import { Specification } from '../Core/Specification';
import { CuentaContable } from '../Aggregates/CuentaContable';
import { EstadoCuenta } from '../Enums/EstadoCuenta';

export class CuentaActivaSpecification implements Specification<CuentaContable> {
  isSatisfiedBy(candidate: CuentaContable): boolean {
    return candidate.props.estado === EstadoCuenta.ACTIVA;
  }
}
""")

write_file('Specifications/CuentaEsImputableSpecification.ts', r"""
import { Specification } from '../Core/Specification';
import { CuentaContable } from '../Aggregates/CuentaContable';

export class CuentaEsImputableSpecification implements Specification<CuentaContable> {
  isSatisfiedBy(candidate: CuentaContable): boolean {
    return candidate.props.esImputable;
  }
}
""")

# ----------------- FASE 14: REPOSITORIES -----------------
write_file('Repositories/ICuentaContableRepository.ts', r"""
import { CuentaContable } from '../Aggregates/CuentaContable';
import { CuentaId } from '../Ids/CuentaId';
import { PlanCuentaId } from '../Ids/PlanCuentaId';
import { Repository } from '../Core/Repository';

export interface ICuentaContableRepository extends Repository<CuentaContable> {
  findById(id: CuentaId): Promise<CuentaContable | null>;
  findByPlan(planId: PlanCuentaId): Promise<CuentaContable[]>;
}
""")

write_file('Repositories/IPlanDeCuentasRepository.ts', r"""
import { PlanDeCuentas } from '../Aggregates/PlanDeCuentas';
import { PlanCuentaId } from '../Ids/PlanCuentaId';
import { EmpresaId } from '../Ids/EmpresaId';
import { Repository } from '../Core/Repository';

export interface IPlanDeCuentasRepository extends Repository<PlanDeCuentas> {
  findById(id: PlanCuentaId): Promise<PlanDeCuentas | null>;
  findByEmpresa(empresaId: EmpresaId): Promise<PlanDeCuentas[]>;
}
""")

write_file('Repositories/IAsientoRepository.ts', r"""
import { AsientoContable } from '../Aggregates/AsientoContable';
import { AsientoId } from '../Ids/AsientoId';
import { Repository } from '../Core/Repository';

export interface IAsientoRepository extends Repository<AsientoContable> {
  findById(id: AsientoId): Promise<AsientoContable | null>;
}
""")

write_file('Repositories/IComprobanteRepository.ts', r"""
import { ComprobanteContable } from '../Aggregates/ComprobanteContable';
import { ComprobanteId } from '../Ids/ComprobanteId';
import { Repository } from '../Core/Repository';

export interface IComprobanteRepository extends Repository<ComprobanteContable> {
  findById(id: ComprobanteId): Promise<ComprobanteContable | null>;
}
""")

# ----------------- FASE 15: CQRS CONTRACTS -----------------
write_file('CQRS/ICommand.ts', r"""
export interface ICommand {}
export interface ICommandHandler<TCommand extends ICommand, TResult> {
  handle(command: TCommand): Promise<TResult>;
}
""")

write_file('CQRS/IQuery.ts', r"""
export interface IQuery {}
export interface IQueryHandler<TQuery extends IQuery, TResult> {
  handle(query: TQuery): Promise<TResult>;
}
""")

# ----------------- FASE 17: KERNEL CONTRACTS -----------------
write_file('KernelContracts/IAccountingKernel.ts', r"""
export interface IAccountingKernel {
  // Aggregate entry point for accounting logic
}
export interface IJournalEngine {}
export interface ILedgerEngine {}
export interface IBalanceEngine {}
export interface IPostingEngine {}
export interface IValidationEngine {}
""")

print("Accounting Generator Part 2 executed.")

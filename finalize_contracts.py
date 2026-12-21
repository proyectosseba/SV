import os

root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\domain\src'

def write_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(full_path), exist_ok=True)
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content.strip() + '\n')

# ----------------- FASE 2: POSTING RESULT -----------------
write_file('KernelContracts/PostingResult.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { DomainEvent } from '../Core/DomainEvent';
import { Result } from '@sv/shared';

export enum PostingEstado {
  SUCCESS = 'SUCCESS',
  FAILED = 'FAILED',
  WARNING = 'WARNING'
}

interface PostingResultProps {
  estado: PostingEstado;
  numeroAsiento: string;
  correlationId: string;
  executionTime: number;
  warnings: string[];
  errores: string[];
  domainEvents: DomainEvent[];
}

export class PostingResult extends ValueObject<PostingResultProps> {
  private constructor(props: PostingResultProps) { super(props); }

  get estado(): PostingEstado { return this.props.estado; }
  get numeroAsiento(): string { return this.props.numeroAsiento; }
  get correlationId(): string { return this.props.correlationId; }
  get executionTime(): number { return this.props.executionTime; }
  get warnings(): string[] { return [...this.props.warnings]; }
  get errores(): string[] { return [...this.props.errores]; }
  get domainEvents(): DomainEvent[] { return [...this.props.domainEvents]; }

  public static create(props: PostingResultProps): Result<PostingResult> {
    return Result.ok<PostingResult>(new PostingResult(props));
  }
}
""")

# ----------------- FASE 5: ACCOUNTING CONTEXT -----------------
write_file('KernelContracts/AccountingContext.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { TenantId } from '../Ids/TenantId';
import { EmpresaId } from '../Ids/EmpresaId';
import { PeriodoId } from '../Ids/PeriodoId';
import { UsuarioId } from '../Ids/UsuarioId';
import { CorrelationId } from '../Primitives/CorrelationId';
import { FechaContable } from '../Primitives/FechaContable';
import { CurrencyCode } from '../ValueObjects/CurrencyCode';
import { Result } from '@sv/shared';

interface AccountingContextProps {
  tenantId: TenantId;
  empresaId: EmpresaId;
  periodoId: PeriodoId;
  usuarioId: UsuarioId;
  correlationId: CorrelationId;
  fechaContable: FechaContable;
  moneda: CurrencyCode;
}

export class AccountingContext extends ValueObject<AccountingContextProps> {
  private constructor(props: AccountingContextProps) { super(props); }

  get tenantId(): TenantId { return this.props.tenantId; }
  get empresaId(): EmpresaId { return this.props.empresaId; }
  get periodoId(): PeriodoId { return this.props.periodoId; }
  get usuarioId(): UsuarioId { return this.props.usuarioId; }
  get correlationId(): CorrelationId { return this.props.correlationId; }
  get fechaContable(): FechaContable { return this.props.fechaContable; }
  get moneda(): CurrencyCode { return this.props.moneda; }

  public static create(props: AccountingContextProps): Result<AccountingContext> {
    return Result.ok<AccountingContext>(new AccountingContext(props));
  }
}
""")

# ----------------- FASE 3 & 4: VALIDATION PIPELINE -----------------
write_file('KernelContracts/IAccountingRule.ts', r"""
import { AsientoContable } from '../Aggregates/AsientoContable';
import { AccountingContext } from './AccountingContext';
import { Result } from '@sv/shared';

export interface IAccountingRule {
  validate(asiento: AsientoContable, context: AccountingContext): Promise<Result<void>>;
}
""")

write_file('KernelContracts/AccountingValidationPipeline.ts', r"""
import { IAccountingRule } from './IAccountingRule';
import { AsientoContable } from '../Aggregates/AsientoContable';
import { AccountingContext } from './AccountingContext';
import { Result } from '@sv/shared';

export class AccountingValidationPipeline {
  private rules: IAccountingRule[] = [];

  public addRule(rule: IAccountingRule): void {
    this.rules.push(rule);
  }

  public async execute(asiento: AsientoContable, context: AccountingContext): Promise<Result<void>> {
    for (const rule of this.rules) {
      const result = await rule.validate(asiento, context);
      if (result.isFailure) {
        return Result.fail<void>(result.error as string);
      }
    }
    return Result.ok<void>();
  }
}
""")

# ----------------- FASE 1 & 6: KERNEL & LEDGER CONTRACTS -----------------
write_file('KernelContracts/IAccountingEngine.ts', r"""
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
""")

write_file('KernelContracts/LedgerEngines.ts', r"""
export interface IJournalEngine {}
export interface ILedgerEngine {}
export interface IBalanceEngine {}
export interface IClosingEngine {}
export interface IReversalEngine {}
""")

# Overwrite IAccountingKernel to clean up previous Sprint phases
write_file('KernelContracts/IAccountingKernel.ts', r"""
export * from './IAccountingEngine';
export * from './LedgerEngines';
export * from './AccountingContext';
export * from './PostingResult';
export * from './IAccountingRule';
export * from './AccountingValidationPipeline';
""")

# ----------------- FASE 7: ACCOUNTING COMMANDS -----------------
write_file('CQRS/AccountingCommands.ts', r"""
import { ICommand } from './ICommand';

export class PostJournalCommand implements ICommand {
  constructor(public readonly asientoId: string) {}
}

export class ReverseJournalCommand implements ICommand {
  constructor(public readonly asientoId: string, public readonly motivo: string) {}
}

export class ClosePeriodCommand implements ICommand {
  constructor(public readonly periodoId: string) {}
}

export class ReopenPeriodCommand implements ICommand {
  constructor(public readonly periodoId: string, public readonly justificacion: string) {}
}

export class ValidateJournalCommand implements ICommand {
  constructor(public readonly asientoId: string) {}
}
""")

# ----------------- FASE 8: KERNEL EVENTS -----------------
write_file('Events/KernelEvents.ts', r"""
import { BusinessEvent } from './BusinessEvent';

export class JournalPosted extends BusinessEvent<{ asientoId: string }> {
  constructor(asientoId: string, version: number = 1, correlationId?: string) {
    super(asientoId, { asientoId }, version, correlationId);
  }
}

export class JournalRejected extends BusinessEvent<{ asientoId: string; reason: string }> {
  constructor(asientoId: string, reason: string, version: number = 1, correlationId?: string) {
    super(asientoId, { asientoId, reason }, version, correlationId);
  }
}

export class JournalReversed extends BusinessEvent<{ asientoId: string; reversalAsientoId: string }> {
  constructor(asientoId: string, reversalAsientoId: string, version: number = 1, correlationId?: string) {
    super(asientoId, { asientoId, reversalAsientoId }, version, correlationId);
  }
}

export class PeriodClosed extends BusinessEvent<{ periodoId: string }> {
  constructor(periodoId: string, version: number = 1, correlationId?: string) {
    super(periodoId, { periodoId }, version, correlationId);
  }
}

export class PeriodReopened extends BusinessEvent<{ periodoId: string }> {
  constructor(periodoId: string, version: number = 1, correlationId?: string) {
    super(periodoId, { periodoId }, version, correlationId);
  }
}

export class BalanceCalculated extends BusinessEvent<{ periodoId: string }> {
  constructor(periodoId: string, version: number = 1, correlationId?: string) {
    super(periodoId, { periodoId }, version, correlationId);
  }
}
""")

# Update index.ts to export the new files
write_file('index.ts', r"""
// --- DOMINIO CONGELADO --- //

// Core
export * from './Core/Entity';
export * from './Core/AggregateRoot';
export * from './Core/ValueObject';
export * from './Core/DomainEvent';
export * from './Core/DomainError';
export * from './Core/Repository';
export * from './Core/Specification';
export * from './Core/DomainService';
export * from './Core/Factory';

// Primitives
export * from './Primitives/DomainId';
export * from './Primitives/AuditId';
export * from './Primitives/CorrelationId';
export * from './Primitives/FechaContable';
export * from './Primitives/Percentage';
export * from './Primitives/Version';

// IDs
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

// Entities
export * from './Entities/PlanVersion';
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

// ValueObjects
export * from './ValueObjects/AuditMetadata';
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
export * from './Enums/EstadoEmpresa';
export * from './Enums/EstadoPeriodo';
export * from './Enums/EstadoUsuario';
export * from './Enums/TipoEmpresa';
export * from './Enums/TipoUsuario';
export * from './Enums/RolUsuario';
export * from './Enums/TipoMoneda';

// Events
export * from './Events/BusinessEvent';
export * from './Events/KernelEvents';
export * from './Events/CuentaActivada';
export * from './Events/CuentaCreada';
export * from './Events/CuentaDesactivada';
export * from './Events/EmpresaActualizada';
export * from './Events/EmpresaCreada';
export * from './Events/MovimientoContableCreado';
export * from './Events/PeriodoAbierto';
export * from './Events/PeriodoCerrado';
export * from './Events/PeriodoContableBloqueado';
export * from './Events/PeriodoContableReabierto';
export * from './Events/PlanCreado';
export * from './Events/PlanVersionCreada';
export * from './Events/TenantCreado';
export * from './Events/UsuarioCreado';
export * from './Events/UsuarioDeshabilitado';

// Repositories
export * from './Repositories/IAsientoRepository';
export * from './Repositories/IBalanceRepository';
export * from './Repositories/IComprobanteRepository';
export * from './Repositories/ICuentaContableRepository';
export * from './Repositories/IEmpresaRepository';
export * from './Repositories/IJournalRepository';
export * from './Repositories/ILedgerRepository';
export * from './Repositories/IMovimientoRepository';
export * from './Repositories/IPeriodoRepository';
export * from './Repositories/IPlanDeCuentasRepository';
export * from './Repositories/ITenantRepository';
export * from './Repositories/IUsuarioRepository';

// Specifications
export * from './Specifications/CuentaActivaSpecification';
export * from './Specifications/CuentaConciliableSpecification';
export * from './Specifications/CuentaEsImputableSpecification';
export * from './Specifications/CuentaPuedeRecibirMovimientoSpecification';
export * from './Specifications/CuentaResultadoSpecification';
export * from './Specifications/CuentaTemporalSpecification';
export * from './Specifications/EmpresaActivaSpecification';
export * from './Specifications/PeriodoAbiertoSpecification';
export * from './Specifications/PeriodoDisponibleSpecification';
export * from './Specifications/TenantActivoSpecification';
export * from './Specifications/UsuarioActivoSpecification';

// Policies
export * from './Policies/BalancePolicy';
export * from './Policies/CuentaPolicy';
export * from './Policies/JerarquiaPolicy';
export * from './Policies/JournalPolicy';
export * from './Policies/LedgerPolicy';
export * from './Policies/PeriodoPolicy';
export * from './Policies/PlanCuentaPolicy';
export * from './Policies/PostingPolicy';
export * from './Policies/VersionPolicy';

// Factories
export * from './Factories/AccountingPeriodFactory';
export * from './Factories/AsientoFactory';
export * from './Factories/ComprobanteFactory';
export * from './Factories/CuentaFactory';
export * from './Factories/MovimientoFactory';
export * from './Factories/PlanCuentaFactory';
export * from './Factories/PlanVersionFactory';
export * from './Factories/PostingContextFactory';
export * from './Factories/TenantFactory';

// Errors
export * from './Errors/DomainErrors';

// CQRS
export * from './CQRS/ICommand';
export * from './CQRS/IQuery';
export * from './CQRS/AccountingCommands';

// Kernel Contracts
export * from './KernelContracts/IAccountingKernel';
""")

print("Final domain freeze contracts generated.")

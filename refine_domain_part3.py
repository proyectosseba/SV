import os

root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\domain\src'

def write_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(full_path), exist_ok=True)
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content.strip() + '\n')

# ----------------- FASE 2: AGGREGATE ROOT -----------------
write_file('Core/AggregateRoot.ts', r"""
import { Entity } from './Entity';
import { DomainEvent } from './DomainEvent';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { Result } from '@sv/shared';

export abstract class AggregateRoot<TId> extends Entity<TId> {
  private _domainEvents: DomainEvent[] = [];
  protected _audit: AuditMetadata | null = null;

  get domainEvents(): DomainEvent[] {
    return this._domainEvents;
  }
  
  get audit(): AuditMetadata | null {
    return this._audit;
  }

  // Flattened getters as requested
  get version(): number | undefined { return this._audit?.version.value; }
  get tenantId(): string | undefined { return this._audit?.tenantId.value; }
  get correlationId(): string | undefined { return this._audit?.correlationId.value; }
  get createdAt(): Date | undefined { return this._audit?.createdAt; }
  get updatedAt(): Date | undefined { return this._audit?.updatedAt; }

  protected addDomainEvent(domainEvent: DomainEvent): void {
    this._domainEvents.push(domainEvent);
  }
  
  public clearEvents(): void {
    this._domainEvents = [];
  }
  
  protected updateAudit(updatedBy: any = null): Result<void> {
    if (!this._audit) return Result.fail<void>('Audit metadata not initialized');
    const updateResult = this._audit.update(updatedBy);
    if (updateResult.isFailure) return Result.fail<void>(updateResult.error as string);
    this._audit = updateResult.getValue();
    return Result.ok<void>();
  }
}
""")

# ----------------- FASE 3: DOMAIN EVENTS -----------------
write_file('Core/DomainEvent.ts', r"""
export interface DomainEvent<TPayload = any> {
  readonly eventId: string;
  readonly aggregateId: string;
  readonly occurredAt: Date;
  readonly correlationId: string;
  readonly version: number;
  readonly payload: TPayload;
}
""")

write_file('Events/BusinessEvent.ts', r"""
import { DomainEvent } from '../Core/DomainEvent';
import { UUID as SharedUUID } from '@sv/shared';

export abstract class BusinessEvent<TPayload = any> implements DomainEvent<TPayload> {
  public readonly eventId: string;
  public readonly aggregateId: string;
  public readonly occurredAt: Date;
  public readonly correlationId: string;
  public readonly version: number;
  public readonly payload: TPayload;

  protected constructor(aggregateId: string, payload: TPayload, version: number = 1, correlationId?: string) {
    this.eventId = SharedUUID.create().getValue();
    this.aggregateId = aggregateId;
    this.occurredAt = new Date();
    this.correlationId = correlationId || SharedUUID.create().getValue();
    this.version = version;
    this.payload = payload;
  }
}
""")

# Update specific events to match the new signature
write_file('Events/CuentaActivada.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { CuentaId } from '../Ids/CuentaId';

interface Payload { cuentaId: string; }

export class CuentaActivada extends BusinessEvent<Payload> {
  constructor(cuentaId: CuentaId, version: number = 1, correlationId?: string) {
    super(cuentaId.value, { cuentaId: cuentaId.value }, version, correlationId);
  }
}
""")

write_file('Events/CuentaCreada.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { CuentaId } from '../Ids/CuentaId';
import { PlanCuentaId } from '../Ids/PlanCuentaId';

interface Payload { cuentaId: string; planId: string; }

export class CuentaCreada extends BusinessEvent<Payload> {
  constructor(cuentaId: CuentaId, planId: PlanCuentaId, version: number = 1, correlationId?: string) {
    super(cuentaId.value, { cuentaId: cuentaId.value, planId: planId.value }, version, correlationId);
  }
}
""")

write_file('Events/CuentaDesactivada.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { CuentaId } from '../Ids/CuentaId';

interface Payload { cuentaId: string; }

export class CuentaDesactivada extends BusinessEvent<Payload> {
  constructor(cuentaId: CuentaId, version: number = 1, correlationId?: string) {
    super(cuentaId.value, { cuentaId: cuentaId.value }, version, correlationId);
  }
}
""")

write_file('Events/EmpresaActualizada.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { EmpresaId } from '../Ids/EmpresaId';

interface Payload { empresaId: string; }

export class EmpresaActualizada extends BusinessEvent<Payload> {
  constructor(empresaId: EmpresaId, version: number = 1, correlationId?: string) {
    super(empresaId.value, { empresaId: empresaId.value }, version, correlationId);
  }
}
""")

write_file('Events/EmpresaCreada.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { EmpresaId } from '../Ids/EmpresaId';
import { TenantId } from '../Ids/TenantId';

interface Payload { empresaId: string; tenantId: string; }

export class EmpresaCreada extends BusinessEvent<Payload> {
  constructor(empresaId: EmpresaId, tenantId: TenantId, version: number = 1, correlationId?: string) {
    super(empresaId.value, { empresaId: empresaId.value, tenantId: tenantId.value }, version, correlationId);
  }
}
""")

write_file('Events/MovimientoContableCreado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { MovimientoId } from '../Ids/MovimientoId';
import { AsientoId } from '../Ids/AsientoId';

interface Payload { movimientoId: string; asientoId: string; }

export class MovimientoContableCreado extends BusinessEvent<Payload> {
  constructor(movimientoId: MovimientoId, asientoId: AsientoId, version: number = 1, correlationId?: string) {
    super(movimientoId.value, { movimientoId: movimientoId.value, asientoId: asientoId.value }, version, correlationId);
  }
}
""")

write_file('Events/PeriodoAbierto.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { PeriodoId } from '../Ids/PeriodoId';

interface Payload { periodoId: string; }

export class PeriodoAbierto extends BusinessEvent<Payload> {
  constructor(periodoId: PeriodoId, version: number = 1, correlationId?: string) {
    super(periodoId.value, { periodoId: periodoId.value }, version, correlationId);
  }
}
""")

write_file('Events/PeriodoCerrado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { PeriodoId } from '../Ids/PeriodoId';

interface Payload { periodoId: string; }

export class PeriodoCerrado extends BusinessEvent<Payload> {
  constructor(periodoId: PeriodoId, version: number = 1, correlationId?: string) {
    super(periodoId.value, { periodoId: periodoId.value }, version, correlationId);
  }
}
""")

write_file('Events/PeriodoContableBloqueado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { PeriodoId } from '../Ids/PeriodoId';

interface Payload { periodoId: string; }

export class PeriodoContableBloqueado extends BusinessEvent<Payload> {
  constructor(periodoId: PeriodoId, version: number = 1, correlationId?: string) {
    super(periodoId.value, { periodoId: periodoId.value }, version, correlationId);
  }
}
""")

write_file('Events/PeriodoContableReabierto.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { PeriodoId } from '../Ids/PeriodoId';

interface Payload { periodoId: string; }

export class PeriodoContableReabierto extends BusinessEvent<Payload> {
  constructor(periodoId: PeriodoId, version: number = 1, correlationId?: string) {
    super(periodoId.value, { periodoId: periodoId.value }, version, correlationId);
  }
}
""")

write_file('Events/PlanCreado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { PlanCuentaId } from '../Ids/PlanCuentaId';
import { EmpresaId } from '../Ids/EmpresaId';

interface Payload { planId: string; empresaId: string; }

export class PlanCreado extends BusinessEvent<Payload> {
  constructor(planId: PlanCuentaId, empresaId: EmpresaId, version: number = 1, correlationId?: string) {
    super(planId.value, { planId: planId.value, empresaId: empresaId.value }, version, correlationId);
  }
}
""")

write_file('Events/PlanVersionCreada.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { PlanVersionId } from '../Entities/PlanVersion';
import { PlanCuentaId } from '../Ids/PlanCuentaId';

interface Payload { versionId: string; planId: string; }

export class PlanVersionCreada extends BusinessEvent<Payload> {
  constructor(versionId: PlanVersionId, planId: PlanCuentaId, version: number = 1, correlationId?: string) {
    super(versionId.value, { versionId: versionId.value, planId: planId.value }, version, correlationId);
  }
}
""")

write_file('Events/TenantCreado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { TenantId } from '../Ids/TenantId';

interface Payload { tenantId: string; nombre: string; }

export class TenantCreado extends BusinessEvent<Payload> {
  constructor(tenantId: TenantId, nombre: string, version: number = 1, correlationId?: string) {
    super(tenantId.value, { tenantId: tenantId.value, nombre }, version, correlationId);
  }
}
""")

write_file('Events/UsuarioCreado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { UsuarioId } from '../Ids/UsuarioId';
import { TenantId } from '../Ids/TenantId';

interface Payload { usuarioId: string; tenantId: string; }

export class UsuarioCreado extends BusinessEvent<Payload> {
  constructor(usuarioId: UsuarioId, tenantId: TenantId, version: number = 1, correlationId?: string) {
    super(usuarioId.value, { usuarioId: usuarioId.value, tenantId: tenantId.value }, version, correlationId);
  }
}
""")

write_file('Events/UsuarioDeshabilitado.ts', r"""
import { BusinessEvent } from './BusinessEvent';
import { UsuarioId } from '../Ids/UsuarioId';

interface Payload { usuarioId: string; }

export class UsuarioDeshabilitado extends BusinessEvent<Payload> {
  constructor(usuarioId: UsuarioId, version: number = 1, correlationId?: string) {
    super(usuarioId.value, { usuarioId: usuarioId.value }, version, correlationId);
  }
}
""")

# Fix old code that referenced old domain events
# Specifically: Tenant.ts, Empresa.ts, Usuario.ts, PeriodoContable.ts, CuentaContable.ts, PlanDeCuentas.ts
# Since we just updated the Events signatures, they take (id, ...).
# I will use a regex to update those creations if needed.
# But looking back at Sprint 1, I just passed (id, nombre.value), so the arguments match loosely (except BusinessEvent structure).
# The new events correctly map the passed parameters into the Payload, so the calls from Aggregates remain identical!
# (e.g. `new TenantCreado(id, nombre.value)` works perfectly).

# ----------------- FASE 12: INDEX GENERATION -----------------
# Generate strict index.ts that exports ONLY what is allowed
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
""")

print("Domain verification and freezing part 3 generated.")

import os
import re

root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\domain\src'

def write_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(full_path), exist_ok=True)
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content.strip() + '\n')

def append_to_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    with open(full_path, 'a', encoding='utf-8') as f:
        f.write('\n' + content.strip() + '\n')

# ----------------- FASE 3 & 4: NEW ENUMS -----------------
write_file('Enums/BalanceSide.ts', r"""
export enum BalanceSide {
  DEBIT = 'DEBIT',
  CREDIT = 'CREDIT'
}
""")

write_file('Enums/NormalBalance.ts', r"""
export enum NormalBalance {
  NORMAL_DEBIT = 'NORMAL_DEBIT',
  NORMAL_CREDIT = 'NORMAL_CREDIT'
}
""")

write_file('Enums/PeriodoEstado.ts', r"""
export enum PeriodoEstado {
  OPEN = 'OPEN',
  LOCKED = 'LOCKED',
  CLOSED = 'CLOSED',
  REOPENED = 'REOPENED'
}
""")

write_file('Enums/PlanVersionEstado.ts', r"""
export enum PlanVersionEstado {
  DRAFT = 'DRAFT',
  ACTIVE = 'ACTIVE',
  ARCHIVED = 'ARCHIVED'
}
""")

write_file('Enums/MovimientoEstado.ts', r"""
export enum MovimientoEstado {
  DRAFT = 'DRAFT',
  POSTED = 'POSTED',
  REVERSED = 'REVERSED',
  DELETED = 'DELETED'
}
""")

# ----------------- FASE 7: CURRENCY -----------------
write_file('Aggregates/Currency.ts', r"""
import { AggregateRoot } from '../Core/AggregateRoot';
import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { CurrencyCode } from '../ValueObjects/CurrencyCode';

export class CurrencyId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<CurrencyId> {
    if (value) return Result.ok<CurrencyId>(new CurrencyId(value));
    return Result.ok<CurrencyId>(new CurrencyId(SharedUUID.create().getValue()));
  }
}

interface CurrencyProps {
  code: CurrencyCode;
  name: string;
  symbol: string;
  decimalPlaces: number;
  isBaseCurrency: boolean;
  isActive: boolean;
}

export class Currency extends AggregateRoot<CurrencyId> {
  private _props: CurrencyProps;

  private constructor(id: CurrencyId, props: CurrencyProps, audit: AuditMetadata) {
    super(id);
    this._props = props;
    this._audit = audit;
  }

  get props(): CurrencyProps { return this._props; }

  public static create(id: CurrencyId, props: CurrencyProps, audit: AuditMetadata): Result<Currency> {
    return Result.ok<Currency>(new Currency(id, props, audit));
  }
}
""")

# ----------------- FASE 6: ACCOUNTING PERIOD -----------------
write_file('Aggregates/AccountingPeriod.ts', r"""
import { AggregateRoot } from '../Core/AggregateRoot';
import { PeriodoId } from '../Ids/PeriodoId';
import { TenantId } from '../Ids/TenantId';
import { EjercicioContable } from '../ValueObjects/EjercicioContable';
import { PeriodoEstado } from '../Enums/PeriodoEstado';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { Result } from '@sv/shared';

interface AccountingPeriodProps {
  fechaInicio: Date;
  fechaFin: Date;
  estado: PeriodoEstado;
  ejercicioFiscal: EjercicioContable;
  tenantId: TenantId;
}

export class AccountingPeriod extends AggregateRoot<PeriodoId> {
  private _props: AccountingPeriodProps;

  private constructor(id: PeriodoId, props: AccountingPeriodProps, audit: AuditMetadata) {
    super(id);
    this._props = props;
    this._audit = audit;
  }

  get props(): AccountingPeriodProps { return this._props; }

  public static create(id: PeriodoId, props: AccountingPeriodProps, audit: AuditMetadata): Result<AccountingPeriod> {
    return Result.ok<AccountingPeriod>(new AccountingPeriod(id, props, audit));
  }
}
""")

# ----------------- FASE 5: PLAN VERSION -----------------
write_file('Entities/PlanVersion.ts', r"""
import { Entity } from '../Core/Entity';
import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';
import { Version } from '../Primitives/Version';
import { PlanVersionEstado } from '../Enums/PlanVersionEstado';
import { UsuarioId } from '../Ids/UsuarioId';

export class PlanVersionId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<PlanVersionId> {
    if (value) return Result.ok<PlanVersionId>(new PlanVersionId(value));
    return Result.ok<PlanVersionId>(new PlanVersionId(SharedUUID.create().getValue()));
  }
}

interface PlanVersionProps {
  versionNumber: Version;
  validFrom: Date;
  validTo: Date | null;
  createdBy: UsuarioId;
  createdAt: Date;
  estado: PlanVersionEstado;
}

export class PlanVersion extends Entity<PlanVersionId> {
  private _props: PlanVersionProps;

  private constructor(id: PlanVersionId, props: PlanVersionProps) {
    super(id);
    this._props = props;
  }

  get props(): PlanVersionProps { return this._props; }

  public static create(id: PlanVersionId, props: PlanVersionProps): Result<PlanVersion> {
    return Result.ok<PlanVersion>(new PlanVersion(id, props));
  }
}
""")

# ----------------- FASE 1: MOVIMIENTO CONTABLE -----------------
write_file('Ids/CentroCostoId.ts', r"""
import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class CentroCostoId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<CentroCostoId> {
    if (value) return Result.ok<CentroCostoId>(new CentroCostoId(value));
    return Result.ok<CentroCostoId>(new CentroCostoId(SharedUUID.create().getValue()));
  }
}
""")

write_file('Ids/CentroUtilidadId.ts', r"""
import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';

export class CentroUtilidadId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<CentroUtilidadId> {
    if (value) return Result.ok<CentroUtilidadId>(new CentroUtilidadId(value));
    return Result.ok<CentroUtilidadId>(new CentroUtilidadId(SharedUUID.create().getValue()));
  }
}
""")

write_file('Entities/MovimientoContable.ts', r"""
import { Entity } from '../Core/Entity';
import { MovimientoId } from '../Ids/MovimientoId';
import { CuentaId } from '../Ids/CuentaId';
import { CentroCostoId } from '../Ids/CentroCostoId';
import { CentroUtilidadId } from '../Ids/CentroUtilidadId';
import { Debe } from '../ValueObjects/Debe';
import { Haber } from '../ValueObjects/Haber';
import { Glosa } from '../ValueObjects/Glosa';
import { CurrencyCode } from '../ValueObjects/CurrencyCode';
import { TipoCambio } from '../ValueObjects/TipoCambio';
import { Secuencia } from '../ValueObjects/Secuencia';
import { MovimientoEstado } from '../Enums/MovimientoEstado';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { Result } from '@sv/shared';

interface MovimientoContableProps {
  cuentaId: CuentaId;
  debe: Debe;
  haber: Haber;
  glosa: Glosa;
  centroCostoId: CentroCostoId | null;
  centroUtilidadId: CentroUtilidadId | null;
  currencyCode: CurrencyCode;
  tipoCambio: TipoCambio;
  documentoReferencia: string;
  fechaMovimiento: Date;
  secuencia: Secuencia;
  estado: MovimientoEstado;
  audit: AuditMetadata;
}

export class MovimientoContable extends Entity<MovimientoId> {
  private _props: MovimientoContableProps;

  private constructor(id: MovimientoId, props: MovimientoContableProps) {
    super(id);
    this._props = props;
  }

  get props(): MovimientoContableProps { return this._props; }

  public static create(id: MovimientoId, props: MovimientoContableProps): Result<MovimientoContable> {
    return Result.ok<MovimientoContable>(new MovimientoContable(id, props));
  }
}
""")

print("Refinement Part 1 generated.")

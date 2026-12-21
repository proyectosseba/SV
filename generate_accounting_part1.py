import os

root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\domain\src'

def write_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(full_path), exist_ok=True)
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content.strip() + '\n')

# ----------------- FASE 1: AUDIT METADATA & AGGREGATE UPDATE -----------------
write_file('Primitives/Version.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface VersionProps { value: number; }

export class Version extends ValueObject<VersionProps> {
  private constructor(props: VersionProps) { super(props); }
  get value(): number { return this.props.value; }
  
  public static create(value: number = 1): Result<Version> {
    if (value < 1) return Result.fail<Version>('Version must be greater than 0');
    return Result.ok<Version>(new Version({ value }));
  }

  public increment(): Result<Version> {
    return Version.create(this.value + 1);
  }
}
""")

write_file('ValueObjects/AuditMetadata.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';
import { Version } from '../Primitives/Version';
import { TenantId } from '../Ids/TenantId';
import { CorrelationId } from '../Primitives/CorrelationId';
import { UsuarioId } from '../Ids/UsuarioId';

interface AuditMetadataProps {
  createdAt: Date;
  createdBy: UsuarioId | null;
  updatedAt: Date;
  updatedBy: UsuarioId | null;
  version: Version;
  tenantId: TenantId;
  correlationId: CorrelationId;
  sourceSystem: string;
  traceId: string;
}

export class AuditMetadata extends ValueObject<AuditMetadataProps> {
  private constructor(props: AuditMetadataProps) { super(props); }

  get createdAt(): Date { return this.props.createdAt; }
  get createdBy(): UsuarioId | null { return this.props.createdBy; }
  get updatedAt(): Date { return this.props.updatedAt; }
  get updatedBy(): UsuarioId | null { return this.props.updatedBy; }
  get version(): Version { return this.props.version; }
  get tenantId(): TenantId { return this.props.tenantId; }
  get correlationId(): CorrelationId { return this.props.correlationId; }
  get sourceSystem(): string { return this.props.sourceSystem; }
  get traceId(): string { return this.props.traceId; }

  public static create(
    tenantId: TenantId,
    correlationId: CorrelationId,
    createdBy: UsuarioId | null = null,
    sourceSystem: string = 'CORE',
    traceId: string = ''
  ): Result<AuditMetadata> {
    const versionResult = Version.create(1);
    if (versionResult.isFailure) return Result.fail<AuditMetadata>(versionResult.error as string);

    return Result.ok<AuditMetadata>(new AuditMetadata({
      createdAt: new Date(),
      createdBy,
      updatedAt: new Date(),
      updatedBy: createdBy,
      version: versionResult.getValue(),
      tenantId,
      correlationId,
      sourceSystem,
      traceId
    }));
  }

  public update(updatedBy: UsuarioId | null = null): Result<AuditMetadata> {
    const nextVersionResult = this.props.version.increment();
    if (nextVersionResult.isFailure) return Result.fail<AuditMetadata>(nextVersionResult.error as string);

    return Result.ok<AuditMetadata>(new AuditMetadata({
      ...this.props,
      updatedAt: new Date(),
      updatedBy,
      version: nextVersionResult.getValue()
    }));
  }
}
""")

# We recreate AggregateRoot to include AuditMetadata
write_file('Core/AggregateRoot.ts', r"""
import { Entity } from './Entity';
import { DomainEvent } from './DomainEvent';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { Result } from '@sv/shared';

export abstract class AggregateRoot<TId> extends Entity<TId> {
  private _domainEvents: DomainEvent[] = [];
  protected _audit: AuditMetadata | null = null; // Will be enforced in concrete aggregators

  get domainEvents(): DomainEvent[] {
    return this._domainEvents;
  }
  
  get audit(): AuditMetadata | null {
    return this._audit;
  }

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

# ----------------- FASE 4 & 5: ENUMS & STANDARDS -----------------
write_file('Enums/ClasificacionCuenta.ts', r"""
export enum ClasificacionCuenta {
  ACTIVO = 'ACTIVO',
  PASIVO = 'PASIVO',
  PATRIMONIO = 'PATRIMONIO',
  INGRESO = 'INGRESO',
  COSTO = 'COSTO',
  GASTO = 'GASTO',
  ORDEN = 'ORDEN'
}
""")

write_file('Enums/AccountingStandard.ts', r"""
export enum AccountingStandard {
  PCGA = 'PCGA',
  IFRS = 'IFRS',
  CUSTOM = 'CUSTOM'
}
""")

write_file('Enums/TipoCuenta.ts', r"""
export enum TipoCuenta {
  TITULO = 'TITULO',
  GRUPO = 'GRUPO',
  SUBGRUPO = 'SUBGRUPO',
  CUENTA = 'CUENTA',
  SUBCUENTA = 'SUBCUENTA',
  AUXILIAR = 'AUXILIAR'
}
""")

write_file('Enums/NaturalezaCuenta.ts', r"""
export enum NaturalezaCuenta {
  DEUDORA = 'DEUDORA',
  ACREEDORA = 'ACREEDORA'
}
""")

write_file('Enums/EstadoCuenta.ts', r"""
export enum EstadoCuenta {
  ACTIVA = 'ACTIVA',
  INACTIVA = 'INACTIVA'
}
""")

write_file('Enums/OrigenMovimiento.ts', r"""
export enum OrigenMovimiento {
  MANUAL = 'MANUAL',
  SISTEMA = 'SISTEMA',
  INTEGRACION = 'INTEGRACION'
}
""")

write_file('Enums/TipoSaldo.ts', r"""
export enum TipoSaldo {
  DEUDOR = 'DEUDOR',
  ACREEDOR = 'ACREEDOR',
  CERO = 'CERO'
}
""")

write_file('Enums/TipoDocumentoContable.ts', r"""
export enum TipoDocumentoContable {
  FACTURA_VENTA = 'FACTURA_VENTA',
  FACTURA_COMPRA = 'FACTURA_COMPRA',
  BOLETA = 'BOLETA',
  NOTA_CREDITO = 'NOTA_CREDITO',
  NOTA_DEBITO = 'NOTA_DEBITO',
  RECIBO_HONORARIOS = 'RECIBO_HONORARIOS',
  LIQUIDACION_SUELDO = 'LIQUIDACION_SUELDO',
  VOUCHER = 'VOUCHER',
  OTRO = 'OTRO'
}
""")

write_file('Enums/TipoAsiento.ts', r"""
export enum TipoAsiento {
  APERTURA = 'APERTURA',
  NORMAL = 'NORMAL',
  AJUSTE = 'AJUSTE',
  CIERRE = 'CIERRE'
}
""")

# ----------------- FASE 6: VALUE OBJECTS -----------------
write_file('ValueObjects/CodigoCuenta.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface CodigoCuentaProps { value: string; }

export class CodigoCuenta extends ValueObject<CodigoCuentaProps> {
  private constructor(props: CodigoCuentaProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(value: string): Result<CodigoCuenta> {
    const cleanVal = value.trim();
    if (!cleanVal) return Result.fail<CodigoCuenta>('El código de cuenta no puede estar vacío');
    const isValid = /^[0-9A-Z\.\-]+$/.test(cleanVal);
    if (!isValid) return Result.fail<CodigoCuenta>('El código de cuenta contiene caracteres inválidos');
    return Result.ok<CodigoCuenta>(new CodigoCuenta({ value: cleanVal }));
  }
}
""")

write_file('ValueObjects/NumeroAsiento.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface NumeroAsientoProps { value: string; }

export class NumeroAsiento extends ValueObject<NumeroAsientoProps> {
  private constructor(props: NumeroAsientoProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(value: string): Result<NumeroAsiento> {
    if (!value || value.trim().length === 0) return Result.fail<NumeroAsiento>('El número de asiento es obligatorio');
    return Result.ok<NumeroAsiento>(new NumeroAsiento({ value: value.trim() }));
  }
}
""")

write_file('ValueObjects/Glosa.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface GlosaProps { value: string; }

export class Glosa extends ValueObject<GlosaProps> {
  private constructor(props: GlosaProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(value: string): Result<Glosa> {
    if (!value || value.trim().length === 0) return Result.fail<Glosa>('La glosa no puede estar vacía');
    if (value.length > 255) return Result.fail<Glosa>('La glosa no puede exceder 255 caracteres');
    return Result.ok<Glosa>(new Glosa({ value: value.trim() }));
  }
}
""")

write_file('ValueObjects/PeriodoFiscal.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface PeriodoFiscalProps { anio: number; mes: number; }

export class PeriodoFiscal extends ValueObject<PeriodoFiscalProps> {
  private constructor(props: PeriodoFiscalProps) { super(props); }
  get anio(): number { return this.props.anio; }
  get mes(): number { return this.props.mes; }
  
  public static create(anio: number, mes: number): Result<PeriodoFiscal> {
    if (anio < 1900 || anio > 2100) return Result.fail<PeriodoFiscal>('Año inválido');
    if (mes < 1 || mes > 12) return Result.fail<PeriodoFiscal>('Mes inválido');
    return Result.ok<PeriodoFiscal>(new PeriodoFiscal({ anio, mes }));
  }
}
""")

write_file('ValueObjects/EjercicioContable.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface EjercicioContableProps { anio: number; }

export class EjercicioContable extends ValueObject<EjercicioContableProps> {
  private constructor(props: EjercicioContableProps) { super(props); }
  get anio(): number { return this.props.anio; }
  
  public static create(anio: number): Result<EjercicioContable> {
    if (anio < 1900 || anio > 2100) return Result.fail<EjercicioContable>('Año de ejercicio inválido');
    return Result.ok<EjercicioContable>(new EjercicioContable({ anio }));
  }
}
""")

write_file('ValueObjects/MontoContable.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Money, Result } from '@sv/shared';

export interface MontoProps { amount: Money; }

export abstract class MontoContable extends ValueObject<MontoProps> {
  protected constructor(props: MontoProps) { super(props); }
  get amount(): Money { return this.props.amount; }
}
""")

write_file('ValueObjects/Debe.ts', r"""
import { MontoContable } from './MontoContable';
import { Money, Result } from '@sv/shared';

export class Debe extends MontoContable {
  private constructor(amount: Money) { super({ amount }); }
  
  public static create(amount: Money): Result<Debe> {
    if (amount.getAmount() < 0) return Result.fail<Debe>('El DEBE no puede ser negativo');
    return Result.ok<Debe>(new Debe(amount));
  }
}
""")

write_file('ValueObjects/Haber.ts', r"""
import { MontoContable } from './MontoContable';
import { Money, Result } from '@sv/shared';

export class Haber extends MontoContable {
  private constructor(amount: Money) { super({ amount }); }
  
  public static create(amount: Money): Result<Haber> {
    if (amount.getAmount() < 0) return Result.fail<Haber>('El HABER no puede ser negativo');
    return Result.ok<Haber>(new Haber(amount));
  }
}
""")

write_file('ValueObjects/Saldo.ts', r"""
import { MontoContable } from './MontoContable';
import { Money, Result } from '@sv/shared';
import { TipoSaldo } from '../Enums/TipoSaldo';

export class Saldo extends MontoContable {
  private constructor(amount: Money) { super({ amount }); }
  
  public static create(amount: Money): Result<Saldo> {
    return Result.ok<Saldo>(new Saldo(amount));
  }
  
  public getTipoSaldo(): TipoSaldo {
    if (this.amount.getAmount() > 0) return TipoSaldo.DEUDOR;
    if (this.amount.getAmount() < 0) return TipoSaldo.ACREEDOR;
    return TipoSaldo.CERO;
  }
}
""")

write_file('ValueObjects/CurrencyCode.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';
import { TipoMoneda } from '../Enums/TipoMoneda';

interface CurrencyCodeProps { value: TipoMoneda; }

export class CurrencyCode extends ValueObject<CurrencyCodeProps> {
  private constructor(props: CurrencyCodeProps) { super(props); }
  get value(): TipoMoneda { return this.props.value; }
  
  public static create(value: TipoMoneda): Result<CurrencyCode> {
    return Result.ok<CurrencyCode>(new CurrencyCode({ value }));
  }
}
""")

write_file('ValueObjects/TipoCambio.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface TipoCambioProps { value: number; }

export class TipoCambio extends ValueObject<TipoCambioProps> {
  private constructor(props: TipoCambioProps) { super(props); }
  get value(): number { return this.props.value; }
  
  public static create(value: number): Result<TipoCambio> {
    if (value <= 0) return Result.fail<TipoCambio>('El tipo de cambio debe ser mayor a 0');
    return Result.ok<TipoCambio>(new TipoCambio({ value }));
  }
}
""")

write_file('ValueObjects/Correlativo.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface CorrelativoProps { value: number; }

export class Correlativo extends ValueObject<CorrelativoProps> {
  private constructor(props: CorrelativoProps) { super(props); }
  get value(): number { return this.props.value; }
  
  public static create(value: number): Result<Correlativo> {
    if (value <= 0) return Result.fail<Correlativo>('El correlativo debe ser mayor a 0');
    return Result.ok<Correlativo>(new Correlativo({ value }));
  }
}
""")

write_file('ValueObjects/Secuencia.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface SecuenciaProps { value: number; }

export class Secuencia extends ValueObject<SecuenciaProps> {
  private constructor(props: SecuenciaProps) { super(props); }
  get value(): number { return this.props.value; }
  
  public static create(value: number): Result<Secuencia> {
    if (value < 0) return Result.fail<Secuencia>('La secuencia no puede ser negativa');
    return Result.ok<Secuencia>(new Secuencia({ value }));
  }
}
""")

# ----------------- FASE 7: IDs -----------------
ids = ['PlanCuentaId', 'CuentaId']
for id_name in ids:
    write_file(f'Ids/{id_name}.ts', f"""
import {{ DomainId }} from '../Primitives/DomainId';
import {{ Result, UUID as SharedUUID }} from '@sv/shared';

export class {id_name} extends DomainId {{
  private constructor(value: string) {{ super({{ value }}); }}
  public static create(value?: string): Result<{id_name}> {{
    if (value) {{
      const uuidResult = SharedUUID.fromString(value);
      if (uuidResult.isFailure) return Result.fail<{id_name}>('Invalid UUID for {id_name}');
      return Result.ok<{id_name}>(new {id_name}(value));
    }}
    return Result.ok<{id_name}>(new {id_name}(SharedUUID.create().getValue()));
  }}
}}
""")

print("Accounting Generator Part 1 executed.")

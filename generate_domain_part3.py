import os

root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\domain\src'

def write_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(full_path), exist_ok=True)
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content.strip() + '\n')

# ----------------- FASE 4: VALUE OBJECTS -----------------
write_file('ValueObjects/RUT.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface RUTProps { value: string; }

export class RUT extends ValueObject<RUTProps> {
  private constructor(props: RUTProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(rut: string): Result<RUT> {
    const cleanRut = rut.replace(/[^0-9kK]/g, '').toUpperCase();
    if (cleanRut.length < 8 || cleanRut.length > 9) return Result.fail<RUT>('RUT invalido: Longitud incorrecta');
    
    const body = cleanRut.slice(0, -1);
    const dv = cleanRut.slice(-1);
    
    let sum = 0;
    let multiplier = 2;
    for (let i = body.length - 1; i >= 0; i--) {
      sum += parseInt(body[i], 10) * multiplier;
      multiplier = multiplier < 7 ? multiplier + 1 : 2;
    }
    
    const expectedDv = 11 - (sum % 11);
    const calculatedDv = expectedDv === 11 ? '0' : expectedDv === 10 ? 'K' : expectedDv.toString();
    
    if (dv !== calculatedDv) return Result.fail<RUT>('RUT invalido: Digito verificador incorrecto');
    
    return Result.ok<RUT>(new RUT({ value: cleanRut }));
  }
}
""")

write_file('ValueObjects/Email.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface EmailProps { value: string; }

export class Email extends ValueObject<EmailProps> {
  private constructor(props: EmailProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(email: string): Result<Email> {
    const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!regex.test(email)) return Result.fail<Email>('Email invalido');
    return Result.ok<Email>(new Email({ value: email.toLowerCase() }));
  }
}
""")

write_file('ValueObjects/NombreBase.ts', r"""
import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

export interface NombreProps { value: string; }

export abstract class NombreBase extends ValueObject<NombreProps> {
  protected constructor(props: NombreProps) { super(props); }
  get value(): string { return this.props.value; }
  
  protected static validate(value: string, maxLength: number): Result<string> {
    if (!value || value.trim().length === 0) return Result.fail<string>('El nombre no puede estar vacio');
    if (value.length > maxLength) return Result.fail<string>(`El nombre excede los ${maxLength} caracteres permitidos`);
    return Result.ok<string>(value.trim());
  }
}
""")

write_file('ValueObjects/NombreEmpresa.ts', r"""
import { NombreBase } from './NombreBase';
import { Result } from '@sv/shared';

export class NombreEmpresa extends NombreBase {
  private constructor(value: string) { super({ value }); }
  
  public static create(value: string): Result<NombreEmpresa> {
    const validationResult = this.validate(value, 150);
    if (validationResult.isFailure) return Result.fail<NombreEmpresa>(validationResult.error as string);
    return Result.ok<NombreEmpresa>(new NombreEmpresa(validationResult.getValue()));
  }
}
""")

write_file('ValueObjects/NombrePersona.ts', r"""
import { NombreBase } from './NombreBase';
import { Result } from '@sv/shared';

export class NombrePersona extends NombreBase {
  private constructor(value: string) { super({ value }); }
  
  public static create(value: string): Result<NombrePersona> {
    const validationResult = this.validate(value, 100);
    if (validationResult.isFailure) return Result.fail<NombrePersona>(validationResult.error as string);
    return Result.ok<NombrePersona>(new NombrePersona(validationResult.getValue()));
  }
}
""")

for string_vo in ['Telefono', 'Direccion', 'Pais', 'Ciudad', 'Region', 'CodigoPostal']:
    write_file(f'ValueObjects/{string_vo}.ts', f"""
import {{ ValueObject }} from '../Core/ValueObject';
import {{ Result }} from '@sv/shared';

interface {string_vo}Props {{ value: string; }}

export class {string_vo} extends ValueObject<{string_vo}Props> {{
  private constructor(props: {string_vo}Props) {{ super(props); }}
  get value(): string {{ return this.props.value; }}
  
  public static create(value: string): Result<{string_vo}> {{
    if (!value || value.trim().length === 0) return Result.fail<{string_vo}>('{string_vo} no puede estar vacio');
    return Result.ok<{string_vo}>(new {string_vo}({{ value: value.trim() }}));
  }}
}}
""")

# ----------------- FASE 6: AGGREGATE ROOTS -----------------
write_file('Aggregates/Tenant.ts', r"""
import { AggregateRoot } from '../Core/AggregateRoot';
import { TenantId } from '../Ids/TenantId';
import { NombreEmpresa } from '../ValueObjects/NombreEmpresa';
import { TenantCreado } from '../Events/TenantCreado';
import { Result } from '@sv/shared';

interface TenantProps {
  nombre: NombreEmpresa;
  activo: boolean;
}

export class Tenant extends AggregateRoot<TenantId> {
  private _nombre: NombreEmpresa;
  private _activo: boolean;

  private constructor(id: TenantId, props: TenantProps) {
    super(id);
    this._nombre = props.nombre;
    this._activo = props.activo;
  }

  get nombre(): NombreEmpresa { return this._nombre; }
  get activo(): boolean { return this._activo; }

  public static create(id: TenantId, nombre: NombreEmpresa): Result<Tenant> {
    const tenant = new Tenant(id, { nombre, activo: true });
    tenant.addDomainEvent(new TenantCreado(id, nombre.value));
    return Result.ok<Tenant>(tenant);
  }
  
  public desactivar(): void {
    this._activo = false;
  }
}
""")

write_file('Aggregates/Empresa.ts', r"""
import { AggregateRoot } from '../Core/AggregateRoot';
import { EmpresaId } from '../Ids/EmpresaId';
import { TenantId } from '../Ids/TenantId';
import { RUT } from '../ValueObjects/RUT';
import { NombreEmpresa } from '../ValueObjects/NombreEmpresa';
import { EstadoEmpresa } from '../Enums/EstadoEmpresa';
import { EmpresaCreada } from '../Events/EmpresaCreada';
import { EmpresaActualizada } from '../Events/EmpresaActualizada';
import { Result } from '@sv/shared';

interface EmpresaProps {
  tenantId: TenantId;
  rut: RUT;
  razonSocial: NombreEmpresa;
  estado: EstadoEmpresa;
}

export class Empresa extends AggregateRoot<EmpresaId> {
  private _tenantId: TenantId;
  private _rut: RUT;
  private _razonSocial: NombreEmpresa;
  private _estado: EstadoEmpresa;

  private constructor(id: EmpresaId, props: EmpresaProps) {
    super(id);
    this._tenantId = props.tenantId;
    this._rut = props.rut;
    this._razonSocial = props.razonSocial;
    this._estado = props.estado;
  }

  get tenantId(): TenantId { return this._tenantId; }
  get rut(): RUT { return this._rut; }
  get razonSocial(): NombreEmpresa { return this._razonSocial; }
  get estado(): EstadoEmpresa { return this._estado; }

  public static create(id: EmpresaId, tenantId: TenantId, rut: RUT, razonSocial: NombreEmpresa): Result<Empresa> {
    const empresa = new Empresa(id, { tenantId, rut, razonSocial, estado: EstadoEmpresa.ACTIVA });
    empresa.addDomainEvent(new EmpresaCreada(id, tenantId));
    return Result.ok<Empresa>(empresa);
  }

  public suspender(): Result<void> {
    this._estado = EstadoEmpresa.SUSPENDIDA;
    this.addDomainEvent(new EmpresaActualizada(this._id));
    return Result.ok<void>();
  }
}
""")

write_file('Aggregates/PeriodoContable.ts', r"""
import { AggregateRoot } from '../Core/AggregateRoot';
import { PeriodoId } from '../Ids/PeriodoId';
import { EmpresaId } from '../Ids/EmpresaId';
import { EstadoPeriodo } from '../Enums/EstadoPeriodo';
import { PeriodoAbierto } from '../Events/PeriodoAbierto';
import { PeriodoCerrado } from '../Events/PeriodoCerrado';
import { PeriodoErrors } from '../Errors/DomainErrors';
import { Result } from '@sv/shared';

interface PeriodoContableProps {
  empresaId: EmpresaId;
  anio: number;
  mes: number;
  estado: EstadoPeriodo;
}

export class PeriodoContable extends AggregateRoot<PeriodoId> {
  private _empresaId: EmpresaId;
  private _anio: number;
  private _mes: number;
  private _estado: EstadoPeriodo;

  private constructor(id: PeriodoId, props: PeriodoContableProps) {
    super(id);
    this._empresaId = props.empresaId;
    this._anio = props.anio;
    this._mes = props.mes;
    this._estado = props.estado;
  }

  get empresaId(): EmpresaId { return this._empresaId; }
  get anio(): number { return this._anio; }
  get mes(): number { return this._mes; }
  get estado(): EstadoPeriodo { return this._estado; }

  public static create(id: PeriodoId, empresaId: EmpresaId, anio: number, mes: number): Result<PeriodoContable> {
    const periodo = new PeriodoContable(id, { empresaId, anio, mes, estado: EstadoPeriodo.ABIERTO });
    periodo.addDomainEvent(new PeriodoAbierto(id));
    return Result.ok<PeriodoContable>(periodo);
  }

  public cerrar(): Result<void> {
    if (this._estado === EstadoPeriodo.CERRADO) {
      return Result.fail<void>(new PeriodoErrors.PeriodoCerrado().message);
    }
    this._estado = EstadoPeriodo.CERRADO;
    this.addDomainEvent(new PeriodoCerrado(this._id));
    return Result.ok<void>();
  }
}
""")

write_file('Aggregates/Usuario.ts', r"""
import { AggregateRoot } from '../Core/AggregateRoot';
import { UsuarioId } from '../Ids/UsuarioId';
import { TenantId } from '../Ids/TenantId';
import { Email } from '../ValueObjects/Email';
import { NombrePersona } from '../ValueObjects/NombrePersona';
import { EstadoUsuario } from '../Enums/EstadoUsuario';
import { RolUsuario } from '../Enums/RolUsuario';
import { UsuarioCreado } from '../Events/UsuarioCreado';
import { UsuarioDeshabilitado } from '../Events/UsuarioDeshabilitado';
import { Result } from '@sv/shared';

interface UsuarioProps {
  tenantId: TenantId;
  email: Email;
  nombre: NombrePersona;
  rol: RolUsuario;
  estado: EstadoUsuario;
}

export class Usuario extends AggregateRoot<UsuarioId> {
  private _tenantId: TenantId;
  private _email: Email;
  private _nombre: NombrePersona;
  private _rol: RolUsuario;
  private _estado: EstadoUsuario;

  private constructor(id: UsuarioId, props: UsuarioProps) {
    super(id);
    this._tenantId = props.tenantId;
    this._email = props.email;
    this._nombre = props.nombre;
    this._rol = props.rol;
    this._estado = props.estado;
  }

  get tenantId(): TenantId { return this._tenantId; }
  get email(): Email { return this._email; }
  get nombre(): NombrePersona { return this._nombre; }
  get rol(): RolUsuario { return this._rol; }
  get estado(): EstadoUsuario { return this._estado; }

  public static create(id: UsuarioId, tenantId: TenantId, email: Email, nombre: NombrePersona, rol: RolUsuario): Result<Usuario> {
    const usuario = new Usuario(id, { tenantId, email, nombre, rol, estado: EstadoUsuario.ACTIVO });
    usuario.addDomainEvent(new UsuarioCreado(id, tenantId));
    return Result.ok<Usuario>(usuario);
  }

  public deshabilitar(): Result<void> {
    this._estado = EstadoUsuario.INACTIVO;
    this.addDomainEvent(new UsuarioDeshabilitado(this._id));
    return Result.ok<void>();
  }
}
""")

# ----------------- FASE 12: FACTORIES -----------------
write_file('Factories/TenantFactory.ts', r"""
import { Factory } from '../Core/Factory';
import { Tenant } from '../Aggregates/Tenant';
import { TenantId } from '../Ids/TenantId';
import { NombreEmpresa } from '../ValueObjects/NombreEmpresa';
import { Result } from '@sv/shared';

export interface CreateTenantProps {
  id?: string;
  nombre: string;
}

export class TenantFactory implements Factory<Result<Tenant>, CreateTenantProps> {
  public create(props: CreateTenantProps): Result<Tenant> {
    const idResult = TenantId.create(props.id);
    if (idResult.isFailure) return Result.fail<Tenant>(idResult.error as string);

    const nombreResult = NombreEmpresa.create(props.nombre);
    if (nombreResult.isFailure) return Result.fail<Tenant>(nombreResult.error as string);

    return Tenant.create(idResult.getValue(), nombreResult.getValue());
  }
}
""")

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

export * from './Primitives/DomainId';
export * from './Primitives/AuditId';
export * from './Primitives/CorrelationId';
export * from './Primitives/FechaContable';
export * from './Primitives/Percentage';

export * from './Ids/TenantId';
export * from './Ids/EmpresaId';
export * from './Ids/PeriodoId';
export * from './Ids/UsuarioId';

export * from './ValueObjects/RUT';
export * from './ValueObjects/Email';
export * from './ValueObjects/NombreEmpresa';
export * from './ValueObjects/NombrePersona';

export * from './Aggregates/Tenant';
export * from './Aggregates/Empresa';
export * from './Aggregates/PeriodoContable';
export * from './Aggregates/Usuario';

export * from './Errors/DomainErrors';
""")

print("Part 3 generation script written.")

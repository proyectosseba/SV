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

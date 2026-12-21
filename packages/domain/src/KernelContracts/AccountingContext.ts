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

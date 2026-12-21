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

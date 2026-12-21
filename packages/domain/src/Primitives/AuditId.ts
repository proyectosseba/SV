import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface AuditIdProps { value: string; }

export class AuditId extends ValueObject<AuditIdProps> {
  private constructor(props: AuditIdProps) { super(props); }
  get value(): string { return this.props.value; }
  public static create(value: string): Result<AuditId> {
    if (!value) return Result.fail<AuditId>('AuditId cannot be empty');
    return Result.ok<AuditId>(new AuditId({ value }));
  }
}

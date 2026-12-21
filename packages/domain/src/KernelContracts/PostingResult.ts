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

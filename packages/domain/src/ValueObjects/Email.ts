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

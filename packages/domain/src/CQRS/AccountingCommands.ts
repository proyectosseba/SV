import { ICommand } from './ICommand';

export class PostJournalCommand implements ICommand {
  constructor(public readonly asientoId: string) {}
}

export class ReverseJournalCommand implements ICommand {
  constructor(public readonly asientoId: string, public readonly motivo: string) {}
}

export class ClosePeriodCommand implements ICommand {
  constructor(public readonly periodoId: string) {}
}

export class ReopenPeriodCommand implements ICommand {
  constructor(public readonly periodoId: string, public readonly justificacion: string) {}
}

export class ValidateJournalCommand implements ICommand {
  constructor(public readonly asientoId: string) {}
}

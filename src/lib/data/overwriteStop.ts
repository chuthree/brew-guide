export class OverwriteStop extends Error {
  constructor(
    message: string,
    readonly reason: 'busy' | 'cancelled'
  ) {
    super(message);
  }
}

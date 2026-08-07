const RealDate = Date;
const fixedNow = RealDate.parse("2026-08-05T12:00:00.000Z");

class FixedDate extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [fixedNow]));
  }

  static now() {
    return fixedNow;
  }
}

globalThis.Date = FixedDate;

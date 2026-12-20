import { logger } from './logger.js';

export class PlanStolow {
  constructor(goscie) {
    this.goscie = goscie;
    this.stoly = new Map();
  }

  przydziel() {
    for (const g of this.goscie) {
      const lista = this.stoly.get(g.stolik) ?? [];
      lista.push(`${g.firstName} ${g.lastName}`);
      this.stoly.set(g.stolik, lista);
    }
  }

  wydrukuj() {
    for (const [nr, nazwiska] of this.stoly) {
      logger.info(`stół ${nr}: ${nazwiska.join(', ')}`); // EXPECT: identity -> log
    }
    logger.info(`liczba stołów: ${this.stoly.size}`); // EXPECT-NONE
  }
}

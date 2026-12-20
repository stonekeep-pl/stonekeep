import type { Repository } from 'typeorm';
import { Customer } from './entities/Customer';
import { ServiceOrder } from './entities/ServiceOrder';
import type { Logger } from './logger';
import { SmsClient } from './sms-client';

export class ReminderService {
  constructor(
    private readonly customers: Repository<Customer>,
    private readonly orders: Repository<ServiceOrder>,
    private readonly sms: SmsClient,
    private readonly logger: Logger,
  ) {}

  async remindReady(): Promise<number> {
    const ready = await this.orders.find({ where: { status: 'ready' } });
    let sent = 0;
    for (const o of ready) {
      const c = await this.customers.findOneBy({ id: o.customerId });
      if (!c) continue;
      await this.sms.send(c.phone, `${c.firstName}, auto ${o.orderNo} jest gotowe`);
      sent += 1;
    }
    this.logger.info(`reminders sent: ${sent}`); // EXPECT-NONE
    return sent;
  }

  async remindInspection(customerId: number) {
    const c = await this.customers.findOneBy({ id: customerId });
    if (!c) {
      this.logger.warn(`customer ${customerId} not found`); // EXPECT-NONE
      return;
    }
    if (!c.phone) {
      this.logger.warn(`customer ${c.id} has no phone`); // EXPECT-NONE
      return;
    }
    this.logger.info(`inspection reminder to ${c.lastName}, ${c.phone}`); // EXPECT: identity -> log; contact -> log
    await this.sms.send(c.phone, 'Zapraszamy na przeglad okresowy.');
  }
}

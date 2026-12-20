import type { PrismaClient, Employee } from '@prisma/client';

export class EmployeeRepo {
  constructor(private readonly db: PrismaClient) {}
  byId(id: number): Promise<Employee | null> {
    return this.db.employee.findUnique({ where: { id } });
  }
  async rename(id: number, last_name: string) {
    console.log('zmiana', id); // EXPECT-NONE
    const [row] = await this.db.$queryRaw<Employee[]>`SELECT * FROM employees WHERE id = ${id}`;
    console.log(row.last_name); // EXPECT: identity -> log
    return this.db.$transaction(async (tx) => {
      const e = await tx.employee.update({ where: { id }, data: { last_name } }); // EXPECT: identity -> storage
      console.log(e.seats); // EXPECT-NONE
      console.log(e.work_email); // EXPECT: contact -> log
    });
  }
}

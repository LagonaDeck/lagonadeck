// Client Prisma des lectures qui tolèrent un léger retard. Sans replica (dev,
// tests), c'est le master.
export const READ_REPLICA = Symbol('READ_REPLICA');

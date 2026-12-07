import { Test } from '@nestjs/testing';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { scryptSync } from 'node:crypto';
import { UserService } from './user.service';
import { Prisma, PrismaClient } from '../generated/prisma/client';
import { MailService } from '../mail/mail.service';
import { InvitationService } from '../organization/invitation.service';
import { OrganizationService } from '../organization/organization.service';
import { hashToken } from '../session/utils/token.util';

function prismaError(code: string) {
  return new Prisma.PrismaClientKnownRequestError(`Prisma error ${code}`, {
    code,
    clientVersion: '7.10.0',
  });
}

const uniqueConstraintError = () => prismaError('P2002');

describe('UserService', () => {
  let service: UserService;
  let prisma: {
    $transaction: jest.Mock;
    user: {
      create: jest.Mock;
      update: jest.Mock;
      findUnique: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      deleteMany: jest.Mock;
      updateMany: jest.Mock;
    };
    session: { deleteMany: jest.Mock };
    invitation: { findUnique: jest.Mock };
    organizationMember: { count: jest.Mock };
    emailConfirmation: {
      findUnique: jest.Mock;
      deleteMany: jest.Mock;
      upsert: jest.Mock;
    };
  };
  let mailService: { send: jest.Mock };
  let organizationService: { createPersonal: jest.Mock };
  let invitationService: {
    claimEmailInvitations: jest.Mock;
    acceptIn: jest.Mock;
  };

  const baseUser = {
    id: 'user-1',
    email: 'jane@example.com',
    pendingEmail: null,
    username: 'JaneDoe',
    usernameNormalized: 'janedoe',
    passwordHash: 'hashed',
    salt: 'salt',
    emailConfirmedAt: new Date('2026-01-01T00:00:00.000Z'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn((write: unknown) =>
        typeof write === 'function'
          ? write(prisma)
          : Promise.all(write as unknown[]),
      ),
      user: {
        create: jest.fn(),
        update: jest.fn(),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        deleteMany: jest.fn(),
        updateMany: jest.fn(),
      },
      session: { deleteMany: jest.fn() },
      invitation: { findUnique: jest.fn() },
      organizationMember: { count: jest.fn().mockResolvedValue(0) },
      emailConfirmation: {
        findUnique: jest.fn(),
        deleteMany: jest.fn(),
        upsert: jest.fn(),
      },
    };
    mailService = { send: jest.fn() };
    organizationService = { createPersonal: jest.fn() };
    invitationService = {
      claimEmailInvitations: jest.fn(),
      acceptIn: jest.fn(),
    };

    const module = await Test.createTestingModule({
      providers: [
        UserService,
        { provide: PrismaClient, useValue: prisma },
        { provide: OrganizationService, useValue: organizationService },
        { provide: InvitationService, useValue: invitationService },
        { provide: MailService, useValue: mailService },
      ],
    }).compile();

    service = module.get(UserService);
  });

  describe('create', () => {
    const dto = {
      email: 'jane@example.com',
      username: 'JaneDoe',
      password: 'Sup3rSecret!',
    };
    const unconfirmedUser = { ...baseUser, emailConfirmedAt: null };

    it("hache le mot de passe (scrypt + salt aléatoire) et crée l'utilisateur", async () => {
      prisma.user.create.mockResolvedValue(unconfirmedUser);

      const result = await service.create(dto);

      const { data } = prisma.user.create.mock.calls[0][0];
      expect(data).toMatchObject({
        email: dto.email,
        username: 'JaneDoe',
        usernameNormalized: 'janedoe',
      });
      expect(data.passwordHash).not.toContain(dto.password);
      expect(data.passwordHash).toBe(
        scryptSync(dto.password, data.salt, 64).toString('hex'),
      );
      expect(result).toEqual(unconfirmedUser);
    });

    it("ne crée ni organisation ni invitation avant la confirmation de l'adresse", async () => {
      prisma.user.create.mockResolvedValue(unconfirmedUser);

      await service.create({ ...dto, invitationOrganizationId: 'org-1' });

      expect(organizationService.createPersonal).not.toHaveBeenCalled();
      expect(invitationService.claimEmailInvitations).not.toHaveBeenCalled();
      expect(invitationService.acceptIn).not.toHaveBeenCalled();
      const { emailConfirmation } = prisma.user.create.mock.calls[0][0].data;
      expect(emailConfirmation.create.invitationOrganizationId).toBe('org-1');
    });

    it('génère un salt différent à chaque création', async () => {
      prisma.user.create.mockResolvedValue(unconfirmedUser);

      await service.create(dto);
      await service.create(dto);

      const [first, second] = prisma.user.create.mock.calls.map(
        ([arg]) => arg.data,
      );
      expect(first.salt).not.toBe(second.salt);
      expect(first.passwordHash).not.toBe(second.passwordHash);
    });

    it("envoie le lien de confirmation et n'en stocke que le hash, valable 24 h", async () => {
      prisma.user.create.mockResolvedValue(unconfirmedUser);

      await service.create(dto);

      const { emailConfirmation } = prisma.user.create.mock.calls[0][0].data;
      const [[mail]] = mailService.send.mock.calls;
      expect(mail).toMatchObject({
        template: 'account-confirmation',
        to: baseUser.email,
        username: baseUser.username,
      });
      expect(emailConfirmation.create.tokenHash).toBe(hashToken(mail.token));
      expect(emailConfirmation.create.expiresAt.getTime()).toBeCloseTo(
        Date.now() + 24 * 60 * 60 * 1000,
        -4,
      );
    });

    it('convertit une violation de contrainte unique (P2002) en 409, sans e-mail', async () => {
      prisma.user.create.mockRejectedValue(uniqueConstraintError());

      await expect(service.create(dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(mailService.send).not.toHaveBeenCalled();
    });

    it('propage les autres erreurs sans les convertir', async () => {
      const dbError = new Error('connexion perdue');
      prisma.user.create.mockRejectedValue(dbError);

      await expect(service.create(dto)).rejects.toBe(dbError);
    });
  });

  describe('purgeUnconfirmed', () => {
    const expired = {
      emailConfirmation: { is: { expiresAt: { lt: expect.any(Date) } } },
    };

    it("supprime les comptes jamais confirmés dont le lien a expiré, pour libérer l'adresse, sauf ceux membres d'une organisation", async () => {
      await service.purgeUnconfirmed();

      expect(prisma.user.deleteMany).toHaveBeenCalledWith({
        where: {
          emailConfirmedAt: null,
          memberships: { none: {} },
          ...expired,
        },
      });
    });

    it("oublie la nouvelle adresse d'un profil dont le lien a expiré", async () => {
      await service.purgeUnconfirmed();

      expect(prisma.user.updateMany).toHaveBeenCalledWith({
        where: { pendingEmail: { not: null }, ...expired },
        data: { pendingEmail: null },
      });
    });
  });

  describe('confirmEmail', () => {
    const confirmation = (
      expiresAt: Date,
      invitationOrganizationId: string | null = null,
    ) => ({
      tokenHash: hashToken('token'),
      userId: 'user-1',
      invitationOrganizationId,
      expiresAt,
    });
    const valid = (invitationOrganizationId?: string) =>
      confirmation(new Date(Date.now() + 60_000), invitationOrganizationId);

    describe("d'un compte qui vient de s'inscrire", () => {
      const unconfirmedUser = { ...baseUser, emailConfirmedAt: null };

      beforeEach(() => {
        prisma.emailConfirmation.deleteMany.mockResolvedValue({ count: 1 });
        prisma.user.findUniqueOrThrow.mockResolvedValue(unconfirmedUser);
        prisma.user.update.mockResolvedValue(baseUser);
      });

      it("confirme l'adresse, consomme le lien et crée l'organisation personnelle", async () => {
        prisma.emailConfirmation.findUnique.mockResolvedValue(valid());

        await service.confirmEmail('token');

        expect(prisma.emailConfirmation.deleteMany).toHaveBeenCalledWith({
          where: { tokenHash: hashToken('token') },
        });
        expect(prisma.user.update).toHaveBeenCalledWith({
          where: { id: 'user-1' },
          data: { emailConfirmedAt: expect.any(Date) },
        });
        expect(organizationService.createPersonal).toHaveBeenCalledWith(
          prisma,
          baseUser,
        );
      });

      it('transforme les invitations faites à son adresse en invitations en attente', async () => {
        prisma.emailConfirmation.findUnique.mockResolvedValue(valid());

        await service.confirmEmail('token');

        expect(invitationService.claimEmailInvitations).toHaveBeenCalledWith(
          prisma,
          baseUser,
        );
        expect(invitationService.acceptIn).not.toHaveBeenCalled();
      });

      it("rejoint l'organisation dont il a choisi l'invitation, sans organisation personnelle", async () => {
        prisma.emailConfirmation.findUnique.mockResolvedValue(valid('org-1'));
        prisma.invitation.findUnique.mockResolvedValue({
          organizationId: 'org-1',
          userId: 'user-1',
        });

        await service.confirmEmail('token');

        expect(invitationService.acceptIn).toHaveBeenCalledWith(
          prisma,
          'user-1',
          'org-1',
        );
        expect(organizationService.createPersonal).not.toHaveBeenCalled();
      });

      it("reçoit une organisation personnelle si l'invitation a été révoquée depuis", async () => {
        prisma.emailConfirmation.findUnique.mockResolvedValue(valid('org-1'));
        prisma.invitation.findUnique.mockResolvedValue(null);

        await service.confirmEmail('token');

        expect(invitationService.acceptIn).not.toHaveBeenCalled();
        expect(organizationService.createPersonal).toHaveBeenCalled();
      });

      it("ne crée pas de deuxième organisation à un compte qui est déjà membre d'une organisation", async () => {
        prisma.emailConfirmation.findUnique.mockResolvedValue(valid());
        prisma.organizationMember.count.mockResolvedValue(1);

        await service.confirmEmail('token');

        expect(prisma.user.update).toHaveBeenCalledWith({
          where: { id: 'user-1' },
          data: { emailConfirmedAt: expect.any(Date) },
        });
        expect(organizationService.createPersonal).not.toHaveBeenCalled();
      });

      it("n'aboutit pas si l'organisation ne peut pas être créée", async () => {
        prisma.emailConfirmation.findUnique.mockResolvedValue(valid());
        const dbError = new Error('connexion perdue');
        organizationService.createPersonal.mockRejectedValue(dbError);

        await expect(service.confirmEmail('token')).rejects.toBe(dbError);
      });
    });

    it("remplace l'adresse du compte par la nouvelle adresse confirmée", async () => {
      const updated = { ...baseUser, email: 'janet@example.com' };
      prisma.emailConfirmation.findUnique.mockResolvedValue(valid());
      prisma.emailConfirmation.deleteMany.mockResolvedValue({ count: 1 });
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        ...baseUser,
        pendingEmail: 'janet@example.com',
      });
      prisma.user.update.mockResolvedValue(updated);

      await service.confirmEmail('token');

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { email: 'janet@example.com', pendingEmail: null },
      });
      expect(invitationService.claimEmailInvitations).toHaveBeenCalledWith(
        prisma,
        updated,
      );
      expect(organizationService.createPersonal).not.toHaveBeenCalled();
    });

    it('refuse en 409 une nouvelle adresse prise par un autre compte entre-temps', async () => {
      prisma.emailConfirmation.findUnique.mockResolvedValue(valid());
      prisma.emailConfirmation.deleteMany.mockResolvedValue({ count: 1 });
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        ...baseUser,
        pendingEmail: 'janet@example.com',
      });
      prisma.user.update.mockRejectedValue(uniqueConstraintError());

      await expect(service.confirmEmail('token')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it("n'applique qu'une fois un lien ouvert deux fois en même temps", async () => {
      prisma.emailConfirmation.findUnique.mockResolvedValue(valid());
      prisma.emailConfirmation.deleteMany.mockResolvedValue({ count: 0 });

      await service.confirmEmail('token');

      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(organizationService.createPersonal).not.toHaveBeenCalled();
    });

    it.each([
      ['inconnu', null],
      ['expiré', confirmation(new Date(Date.now() - 1))],
    ])('refuse un lien %s', async (_, found) => {
      prisma.emailConfirmation.findUnique.mockResolvedValue(found);

      await expect(service.confirmEmail('token')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('resendConfirmation', () => {
    const unconfirmed = (sentAt: Date) => ({
      ...baseUser,
      emailConfirmedAt: null,
      emailConfirmation: { createdAt: sentAt },
    });

    it('remplace le lien précédent et envoie le nouveau', async () => {
      prisma.user.findUnique.mockResolvedValue(
        unconfirmed(new Date(Date.now() - 2 * 60_000)),
      );

      await service.resendConfirmation(baseUser.email);

      const { create, update } =
        prisma.emailConfirmation.upsert.mock.calls[0][0];
      const [[mail]] = mailService.send.mock.calls;
      expect(update.tokenHash).toBe(hashToken(mail.token));
      expect(create).toMatchObject({ ...update, userId: baseUser.id });
    });

    it.each([
      ['une adresse sans compte', null],
      [
        'un compte déjà confirmé',
        { ...baseUser, emailConfirmedAt: new Date(), emailConfirmation: null },
      ],
      ["un lien envoyé il y a moins d'une minute", unconfirmed(new Date())],
    ])("n'envoie rien pour %s", async (_, user) => {
      prisma.user.findUnique.mockResolvedValue(user);

      await service.resendConfirmation(baseUser.email);

      expect(prisma.emailConfirmation.upsert).not.toHaveBeenCalled();
      expect(mailService.send).not.toHaveBeenCalled();
    });
  });

  describe('updateProfile', () => {
    beforeEach(() => {
      prisma.user.findUniqueOrThrow.mockResolvedValue(baseUser);
    });

    it("modifie l'utilisateur connecté et recalcule la clé d'unicité du nom", async () => {
      prisma.user.update.mockResolvedValue(baseUser);

      await service.updateProfile('user-1', { username: 'Janet42' });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { username: 'Janet42', usernameNormalized: 'janet42' },
      });
      expect(mailService.send).not.toHaveBeenCalled();
    });

    it("garde l'adresse actuelle et envoie le lien à la nouvelle, sans toucher au nom", async () => {
      prisma.user.update.mockResolvedValue({
        ...baseUser,
        pendingEmail: 'janet@example.com',
      });

      await service.updateProfile('user-1', { email: 'janet@example.com' });

      const { data } = prisma.user.update.mock.calls[0][0];
      const [[mail]] = mailService.send.mock.calls;
      expect(data).toMatchObject({ pendingEmail: 'janet@example.com' });
      expect(data).not.toHaveProperty('email');
      expect(data).not.toHaveProperty('emailConfirmedAt');
      expect(data).not.toHaveProperty('usernameNormalized');
      expect(data.emailConfirmation.upsert.update.tokenHash).toBe(
        hashToken(mail.token),
      );
      expect(mail).toMatchObject({
        template: 'account-confirmation',
        to: 'janet@example.com',
      });
    });

    it("annule le changement en attente quand l'adresse envoyée est l'adresse actuelle", async () => {
      prisma.user.update.mockResolvedValue(baseUser);

      await service.updateProfile('user-1', { email: baseUser.email });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { pendingEmail: null },
      });
      expect(prisma.emailConfirmation.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'user-1' },
      });
      expect(mailService.send).not.toHaveBeenCalled();
    });

    it("refuse en 429 une nouvelle adresse moins d'une minute après le dernier lien, sans e-mail", async () => {
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        ...baseUser,
        emailConfirmation: { createdAt: new Date(Date.now() - 30_000) },
      });

      await expect(
        service.updateProfile('user-1', { email: 'victim@example.com' }),
      ).rejects.toMatchObject({ status: 429 });
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(mailService.send).not.toHaveBeenCalled();
    });

    it('envoie un nouveau lien une minute après le précédent', async () => {
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        ...baseUser,
        emailConfirmation: { createdAt: new Date(Date.now() - 61_000) },
      });
      prisma.user.update.mockResolvedValue({
        ...baseUser,
        pendingEmail: 'janet@example.com',
      });

      await service.updateProfile('user-1', { email: 'janet@example.com' });

      expect(mailService.send).toHaveBeenCalled();
    });

    it('garde le lien en attente quand seul le nom change', async () => {
      prisma.user.update.mockResolvedValue(baseUser);

      await service.updateProfile('user-1', { username: 'Janet42' });

      expect(prisma.emailConfirmation.deleteMany).not.toHaveBeenCalled();
    });

    it("refuse en 409 l'adresse d'un autre compte, sans e-mail", async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        id: 'user-2',
        email: 'taken@example.com',
      });

      await expect(
        service.updateProfile('user-1', { email: 'taken@example.com' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(mailService.send).not.toHaveBeenCalled();
    });

    it('convertit une violation de contrainte unique (P2002) en 409, sans e-mail', async () => {
      prisma.user.update.mockRejectedValue(uniqueConstraintError());

      await expect(
        service.updateProfile('user-1', { username: 'Taken' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(mailService.send).not.toHaveBeenCalled();
    });
  });

  describe('dashboardWidgets', () => {
    it("renvoie une liste vide tant que l'utilisateur n'a rien personnalisé", async () => {
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        dashboardWidgets: null,
      });

      expect(await service.dashboardWidgets('user-1')).toEqual({
        widgets: [],
      });
    });

    it('renvoie les widgets enregistrés, dans leur ordre', async () => {
      const widgets = [
        { id: 'stockValue', visible: false },
        { id: 'dormantStock', visible: true },
      ];
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        dashboardWidgets: widgets,
      });

      expect(await service.dashboardWidgets('user-1')).toEqual({ widgets });
    });
  });

  describe('changePassword', () => {
    beforeEach(() => {
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        ...baseUser,
        salt: 'salt',
        passwordHash: scryptSync('Sup3rSecret!', 'salt', 64).toString('hex'),
      });
    });

    it('refuse un mot de passe actuel incorrect, sans rien modifier', async () => {
      await expect(
        service.changePassword('user-1', 'session-1', {
          currentPassword: 'Wr0ng!pass',
          password: 'N3wSecret!',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.session.deleteMany).not.toHaveBeenCalled();
    });

    it('enregistre le nouveau mot de passe haché avec un nouveau salt', async () => {
      await service.changePassword('user-1', 'session-1', {
        currentPassword: 'Sup3rSecret!',
        password: 'N3wSecret!',
      });

      const { data } = prisma.user.update.mock.calls[0][0];
      expect(data.salt).not.toBe('salt');
      expect(data.passwordHash).toBe(
        scryptSync('N3wSecret!', data.salt, 64).toString('hex'),
      );
    });

    it('ferme les autres sessions et garde la session en cours', async () => {
      await service.changePassword('user-1', 'session-1', {
        currentPassword: 'Sup3rSecret!',
        password: 'N3wSecret!',
      });

      expect(prisma.session.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', id: { not: 'session-1' } },
      });
    });
  });
});

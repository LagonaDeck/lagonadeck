import { HttpException, Injectable } from '@nestjs/common';

export interface OrganizationMembers {
  name: string;
  members: { username: string; email: string }[];
}

@Injectable()
export class IdentityService {
  // Lue à chaque fois : un membre retiré d'une organisation ne voit plus ses
  // notifications.
  async organizationIds(userId: string): Promise<string[]> {
    const response = await fetch(
      `${process.env.IDENTITY_SERVICE_URL}/api/organizations`,
      {
        headers: {
          'x-internal-token': process.env.INTERNAL_TOKEN!,
          'x-user-id': userId,
        },
        signal: AbortSignal.timeout(5000),
      },
    );
    const payload = (await response.json()) as { id: string }[];
    if (!response.ok) {
      throw new HttpException(payload, response.status);
    }
    return payload.map(({ id }) => id);
  }

  async allOrganizationIds(): Promise<string[]> {
    const response = await fetch(
      `${process.env.IDENTITY_SERVICE_URL}/api/internal/organizations`,
      {
        headers: { 'x-internal-token': process.env.INTERNAL_TOKEN! },
        signal: AbortSignal.timeout(5000),
      },
    );
    const payload = (await response.json()) as string[];
    if (!response.ok) {
      throw new HttpException(payload, response.status);
    }
    return payload;
  }

  // null pour une organisation supprimée depuis l'alerte.
  async organization(
    organizationId: string,
  ): Promise<OrganizationMembers | null> {
    const response = await fetch(
      `${process.env.IDENTITY_SERVICE_URL}/api/internal/organizations/${organizationId}`,
      {
        headers: { 'x-internal-token': process.env.INTERNAL_TOKEN! },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (response.status === 404) return null;
    const payload = (await response.json()) as OrganizationMembers;
    if (!response.ok) {
      throw new HttpException(payload, response.status);
    }
    return payload;
  }
}

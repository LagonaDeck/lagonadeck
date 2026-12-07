import {
  ApiProperty,
  ApiPropertyOptional,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsByteLength,
  IsOptional,
  IsUUID,
  IsNotEmpty,
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { User } from '../../../generated/prisma/client';
import { StaffPermission } from '../../../generated/prisma/enums';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// Limite historique de bcrypt, gardée pour ne pas changer le contrat
// de l'API. Elle se mesure en octets UTF-8 : un accent pèse 2 octets, un emoji 4.
const PASSWORD_MAX_BYTES = 72;

export class CreateUserDto {
  @ApiProperty({ example: 'jane.doe@example.com' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  email!: string;

  @ApiProperty({
    example: 'JaneDoe',
    minLength: 3,
    maxLength: 30,
    description:
      'Lettres non accentuées, chiffres, « . », « _ » et « - ». La casse est conservée ; l’unicité, elle, ne tient pas compte de la casse.',
  })
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(30)
  @Matches(/^[A-Za-z0-9._-]+$/, {
    message:
      'Nom d’utilisateur invalide : lettres, chiffres, « . », « _ » et « - »',
  })
  username!: string;

  @ApiProperty({
    example: 'Str0ng!Password',
    minLength: 8,
    description:
      'Au moins 8 caractères et au plus 72 octets UTF-8, une majuscule, une minuscule et un chiffre ou caractère spécial.',
  })
  @IsString()
  @MinLength(8)
  @IsByteLength(0, PASSWORD_MAX_BYTES, {
    message: `Mot de passe trop long (${PASSWORD_MAX_BYTES} octets maximum)`,
  })
  // Classes Unicode (flag `u`) : sans elles, `\W` compte les lettres accentuées
  // comme des caractères spéciaux.
  @Matches(/^(?=.*\p{Ll})(?=.*\p{Lu})(?=.*[\p{N}\p{P}\p{S}]).+$/u, {
    message: 'Mot de passe trop faible',
  })
  password!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Organisation dont on accepte l’invitation en s’inscrivant : le compte la rejoint au lieu de recevoir une organisation personnelle.',
  })
  @IsOptional()
  @IsUUID()
  invitationOrganizationId?: string;
}

// Le mot de passe n'en fait pas partie : il se change avec l'ancien, côté sécurité.
export class UpdateProfileDto extends PartialType(
  PickType(CreateUserDto, ['email', 'username'] as const),
) {}

// `password` est le nouveau mot de passe : mêmes règles qu'à la création du compte.
export class ChangePasswordDto extends PickType(CreateUserDto, [
  'password',
] as const) {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  currentPassword!: string;
}

export class ConfirmEmailDto {
  @ApiProperty({ description: 'Token du lien reçu par e-mail.' })
  @IsString()
  @IsNotEmpty()
  token!: string;
}

export class ResendConfirmationDto extends PickType(CreateUserDto, [
  'email',
] as const) {}

// Large au-dessus du nombre de widgets du frontend : la limite borne la taille
// stockée, elle ne décrit pas le tableau de bord.
const MAX_DASHBOARD_WIDGETS = 50;

export class DashboardWidgetDto {
  @ApiProperty({ example: 'stockValue' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  id!: string;

  @ApiProperty()
  @IsBoolean()
  visible!: boolean;
}

export class DashboardWidgetsDto {
  @ApiProperty({
    type: [DashboardWidgetDto],
    description:
      'Widgets dans l’ordre d’affichage ; vide tant que rien n’est personnalisé.',
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DashboardWidgetDto)
  @ArrayMaxSize(MAX_DASHBOARD_WIDGETS)
  @ArrayUnique((widget: DashboardWidgetDto) => widget.id, {
    message: 'Un widget ne peut apparaître qu’une fois',
  })
  widgets!: DashboardWidgetDto[];
}

/** Vue d'un utilisateur lisible par un tiers : ni email, ni hash, ni salt. */
export class UserPublicDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  username!: string;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  static fromEntity(user: User): UserPublicDto {
    const dto = new UserPublicDto();
    dto.id = user.id;
    dto.username = user.username;
    dto.createdAt = user.createdAt;
    dto.updatedAt = user.updatedAt;
    return dto;
  }
}

/** Vue de l'utilisateur connecté sur son propre compte : avec son email. */
export class CurrentUserDto extends UserPublicDto {
  @ApiProperty()
  email!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Nouvelle adresse en attente de confirmation : `email` reste celle du compte d’ici là.',
  })
  pendingEmail!: string | null;

  @ApiProperty({
    enum: StaffPermission,
    isArray: true,
    description:
      'Permissions de l’équipe LagonaDeck ; vide pour un utilisateur.',
  })
  staffPermissions!: StaffPermission[];

  static override fromEntity(user: User): CurrentUserDto {
    return Object.assign(new CurrentUserDto(), UserPublicDto.fromEntity(user), {
      email: user.email,
      pendingEmail: user.pendingEmail,
      staffPermissions: user.staffPermissions,
    });
  }
}

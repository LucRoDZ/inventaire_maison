import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { USERNAME_PATTERN } from '@inventaire/shared';
import { AuditModule } from '../audit/audit.module';
import { ClockModule } from '../common/clock';
import { ConfigModule } from '../config/config.module';
import { loadLocalEnv } from '../config/load-env';
import { DatabaseModule } from '../database/database.module';
import { PasswordResetService } from './password-reset.service';
import { PasswordService } from './password.service';

/** Only what the script needs: no HTTP server, no first-admin bootstrap, no scheduler. */
@Module({
  imports: [ConfigModule, ClockModule, DatabaseModule, AuditModule],
  providers: [PasswordService, PasswordResetService],
})
class ResetPasswordsCliModule {}

export const USAGE = `Réinitialise les mots de passe des comptes actifs.

  node dist/auth/reset-passwords.cli.js [--dry-run]       liste les comptes concernés (par défaut)
  node dist/auth/reset-passwords.cli.js --apply           réinitialise tous les comptes actifs
  node dist/auth/reset-passwords.cli.js --apply --user <pseudo>   un seul compte

Avec --apply, dans une seule transaction : un mot de passe temporaire aléatoire par compte,
changement obligatoire à la prochaine connexion, toutes les sessions fermées. La liste
« pseudo → mot de passe temporaire » est affichée une seule fois ici, et nulle part ailleurs.`;

export interface CliOptions {
  apply: boolean;
  username?: string;
  help: boolean;
}

export function parseCliArgs(args: string[]): CliOptions {
  const { values } = parseArgs({
    args,
    options: {
      apply: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      user: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
    strict: true,
  });
  if (values.apply && values['dry-run']) throw new Error('--apply et --dry-run sont exclusifs.');
  const username = values.user?.trim().toLowerCase();
  if (username !== undefined && !USERNAME_PATTERN.test(username)) {
    throw new Error('--user : pseudo de 3 à 30 caractères (a-z, 0-9, _ . -).');
  }
  return { apply: values.apply, username, help: values.help };
}

async function run(): Promise<void> {
  loadLocalEnv(__dirname);
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const app = await NestFactory.createApplicationContext(ResetPasswordsCliModule, {
    logger: ['error', 'warn'],
  });
  try {
    const resets = app.get(PasswordResetService);
    if (!options.apply) {
      const targets = await resets.targets(options.username);
      console.log(`Simulation (--dry-run) : ${targets.length} compte(s) actif(s) concerné(s).`);
      for (const target of targets) console.log(`  - ${target.username}`);
      console.log('Rien n’a été modifié. Relancez avec --apply pour réinitialiser.');
      return;
    }
    const results = await resets.reset({ username: options.username });
    if (results.length === 0) {
      console.log('Aucun compte actif concerné : rien n’a été modifié.');
      return;
    }
    console.log(
      `${results.length} mot(s) de passe réinitialisé(s). Toutes leurs sessions sont fermées.`,
    );
    console.log('À transmettre à chaque personne par un canal privé (affiché une seule fois) :\n');
    const width = Math.max(...results.map((r) => r.username.length));
    for (const r of results)
      console.log(`  ${r.username.padEnd(width)}  →  ${r.temporaryPassword}`);
    console.log(
      '\nChaque personne devra choisir un nouveau mot de passe à sa prochaine connexion.',
    );
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  run().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

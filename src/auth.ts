import {
  BadRequestException, Body, type CanActivate, Controller, createParamDecorator, type ExecutionContext,
  ForbiddenException, Get, HttpCode, HttpException, Inject, Injectable, Post, Req, Res, SetMetadata, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request, Response } from 'express';
import { Db, toId, type User } from './db.js';
import { checkPassword, hashPassword } from './password.js';

const WEEK = 7 * 24 * 60 * 60;
const cookie = { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' } as const;
type AuthedRequest = Request & { user: User };

export const Public = () => SetMetadata('public', true);
export const AdminOnly = () => SetMetadata('role', 'admin');
export const UserOnly = () => SetMetadata('role', 'user');
export const Me = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthedRequest>().user);

export function text(value: unknown, label: string, max: number, min = 1) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max) {
    throw new BadRequestException(`${label} must have ${min} to ${max} characters.`);
  }
  return value.trim();
}

export function newPassword(value: unknown) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 200) {
    throw new BadRequestException('Password must have 8 to 200 characters.');
  }
  return hashPassword(value);
}

// Every route needs a login unless it is marked @Public().
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Reflector) private reflector: Reflector, @Inject(JwtService) private jwt: JwtService, @Inject(Db) private db: Db) {}

  async canActivate(ctx: ExecutionContext) {
    if (this.reflector.get('public', ctx.getHandler())) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = /(?:^|; )session=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
    const claims = await this.jwt.verifyAsync<{ sub: string; pw: string }>(token).catch(() => null);
    const user = claims && (await this.db.users.findOne({ _id: toId(claims.sub) }));
    // The salt changes with the password, so a reset ends old sessions.
    if (!user || user.passwordHash.split(':')[0] !== claims.pw) throw new UnauthorizedException('Log in to continue.');
    const role = this.reflector.getAllAndOverride<string>('role', [ctx.getHandler(), ctx.getClass()]);
    if (role && role !== user.role) throw new ForbiddenException(`Only ${role} accounts can do this.`);
    req.user = user;
    return true;
  }
}

const publicUser = (u: User) => ({ id: u._id, name: u.name, login: u.login, role: u.role });

@Controller('api')
export class AuthController {
  constructor(@Inject(Db) private db: Db, @Inject(JwtService) private jwt: JwtService) {}

  @Public() @Post('login') @HttpCode(200)
  async login(@Body() body: Record<string, unknown> = {}, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const login = String(body.login ?? '').trim().toLowerCase().slice(0, 80);
    // Ten tries per 15 minutes, counted per address so nobody can lock another person out.
    const key = `${req.ip} ${login}`;
    const attempts = await this.db.loginAttempts.findOneAndUpdate(
      { _id: key }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(Date.now() + 15 * 60 * 1000) } }, { upsert: true, returnDocument: 'after' },
    );
    if (attempts!.count > 10) throw new HttpException('Too many tries. Wait 15 minutes and try again.', 429);
    const user = await this.db.users.findOne({ login });
    if (!user || !(await checkPassword(String(body.password ?? ''), user.passwordHash))) {
      throw new UnauthorizedException('Wrong login or password.');
    }
    await this.db.loginAttempts.deleteOne({ _id: key });
    const token = await this.jwt.signAsync({ sub: String(user._id), pw: user.passwordHash.split(':')[0] }, { expiresIn: WEEK });
    res.cookie('session', token, { ...cookie, maxAge: WEEK * 1000 });
    return publicUser(user);
  }

  @Public() @Post('logout') @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response) { res.clearCookie('session', cookie); }

  @Get('me')
  me(@Me() user: User) { return publicUser(user); }
}

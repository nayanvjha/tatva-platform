import { Module } from '@nestjs/common';
import { ENV, type Env } from '../../config/env';
import { MeModule } from '../me/me.module';
import { AuthController } from './auth.controller';
import { WebAuthController } from './web-auth.controller';
import { AuthService } from './auth.service';
import { OtpService } from './otp.service';
import { DevLogSmsSender } from './sms/dev-log.sender';
import { DisabledSmsSender } from './sms/disabled.sender';
import { Msg91SmsSender } from './sms/msg91.sender';
import { SMS_SENDER } from './sms/sms-sender';

@Module({
  imports: [MeModule],
  controllers: [AuthController, WebAuthController],
  exports: [OtpService],
  providers: [
    OtpService,
    AuthService,
    {
      provide: SMS_SENDER,
      inject: [ENV],
      useFactory: (env: Env) => {
        if (env.SMS_PROVIDER === 'msg91') {
          return new Msg91SmsSender(
            env.MSG91_AUTH_KEY!,
            env.MSG91_OTP_TEMPLATE_ID!,
            env.MSG91_STEP_UP_TEMPLATE_ID,
          );
        }
        return env.SMS_PROVIDER === 'disabled' ? new DisabledSmsSender() : new DevLogSmsSender();
      },
    },
  ],
})
export class AuthModule {}

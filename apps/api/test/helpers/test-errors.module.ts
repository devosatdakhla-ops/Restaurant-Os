import { Public } from '@nestjs/authentication';
import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Module,
} from '@nestjs/common';
import { AppError, type ErrorCode } from '@ros/shared/errors';

/** Test-only routes that throw, so the exception filter can be exercised end to end. */
@Controller('test-errors')
class TestErrorsController {
  // Public: the error shape, not the session guard, is what these routes test.
  @Public()
  @Get('app-error')
  appError(): never {
    throw new AppError('validation.failed', 'Invalid input', {
      details: [{ path: 'qty' }],
    });
  }

  @Public()
  @Get('unmapped-code')
  unmappedCode(): never {
    // A code with no status mapping yet, as would happen after adding one and forgetting the map.
    throw new AppError(
      'not.in.the.map' as ErrorCode,
      'Should never reach the client',
    );
  }

  @Public()
  @Get('generic')
  generic(): never {
    throw new Error('could not connect with database password');
  }

  @Public()
  @Get('http')
  http(): never {
    throw new HttpException('Not allowed here', HttpStatus.FORBIDDEN);
  }
}

@Module({ controllers: [TestErrorsController] })
export class TestErrorsModule {}

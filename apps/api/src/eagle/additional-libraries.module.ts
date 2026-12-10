import { Controller, Module, SetMetadata, type Type } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { LIBRARY_ROUTE } from '@sekereagle/library-core';
import { AuthModule } from '../auth/auth.module';
import { StorageModule } from '../storage/storage.module';
import { EagleController } from './eagle.controller';
import { EagleProcessingController } from './eagle-processing.controller';
import { EagleTaskCenterController } from './eagle-task-center.controller';
import { EagleUploadController } from './eagle-upload.controller';
import { EagleVectorController } from './eagle-vector.controller';
import { libraryProviders } from './library-capabilities';
import { LIBRARY_MODE } from './library-mode';
import { LibraryPrivacyVisibilityController } from './library-privacy-visibility.controller';

const controllers = {
  assets: EagleController,
  uploads: EagleUploadController,
  processing: EagleProcessingController,
  tasks: EagleTaskCenterController,
  vector: EagleVectorController,
  privacy: LibraryPrivacyVisibilityController,
};

function additionalLibrary(mode: 'WORKS' | 'TEMPORARY') {
  const route = LIBRARY_ROUTE[mode];
  const paths: Record<keyof typeof controllers, string> = {
    assets: route,
    uploads: `${route}/uploads`,
    processing: `admin/${route}-processing`,
    tasks: `${route}/tasks`,
    vector: `${route}/vector`,
    privacy: `${route}/privacy-visibility`,
  };
  const scopedControllers = (Object.keys(controllers) as (keyof typeof controllers)[]).map(
    (key) => {
      // Each base has its own injected dependencies. Inherit their Nest metadata.
      const Base: Type<object> = controllers[key];
      class ScopedController extends Base {}
      Object.defineProperty(ScopedController, 'name', { value: `${mode}_${key}Controller` });
      SetMetadata(LIBRARY_MODE, mode)(ScopedController);
      ApiTags(route)(ScopedController);
      Controller(paths[key])(ScopedController);
      return ScopedController;
    },
  );
  @Module({
    imports: [AuthModule, StorageModule],
    controllers: scopedControllers,
    providers: [...libraryProviders(mode), { provide: LIBRARY_MODE, useValue: mode }],
  })
  class AdditionalLibraryModule {}
  return AdditionalLibraryModule;
}

export const WorksLibraryModule = additionalLibrary('WORKS');
export const TemporaryLibraryModule = additionalLibrary('TEMPORARY');

package com.sekereagle.android;

import androidx.exifinterface.media.ExifInterface;
import java.io.IOException;
import java.io.InputStream;

/** Reads capture metadata without decoding pixels or inspecting the image content. */
final class CameraPhotoFilter {
  private CameraPhotoFilter() {}

  static boolean matches(InputStream input) throws IOException {
    ExifInterface exif = new ExifInterface(input);
    return hasText(exif, ExifInterface.TAG_MODEL)
        || hasText(exif, ExifInterface.TAG_MAKE)
        || hasText(exif, ExifInterface.TAG_LENS_MODEL)
        || positive(exif, ExifInterface.TAG_EXPOSURE_TIME)
        || positive(exif, ExifInterface.TAG_F_NUMBER)
        || positive(exif, ExifInterface.TAG_PHOTOGRAPHIC_SENSITIVITY)
        || positive(exif, ExifInterface.TAG_FOCAL_LENGTH)
        || positive(exif, ExifInterface.TAG_FOCAL_LENGTH_IN_35MM_FILM);
  }

  private static boolean hasText(ExifInterface exif, String tag) {
    String value = exif.getAttribute(tag);
    return value != null && !value.isBlank() && !value.trim().equalsIgnoreCase("unknown");
  }

  private static boolean positive(ExifInterface exif, String tag) {
    double value = exif.getAttributeDouble(tag, 0);
    return Double.isFinite(value) && value > 0;
  }
}

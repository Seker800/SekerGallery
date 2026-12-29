package com.sekereagle.android.core;

import static org.junit.Assert.assertEquals;

import java.util.Locale;
import org.junit.Test;

public class BackupPolicyHexTest {
  @Test
  public void allByteValuesKeepExistingLowercaseCacheAndJournalKeys() {
    byte[] bytes = new byte[256];
    StringBuilder expected = new StringBuilder();
    for (int index = 0; index < bytes.length; index++) {
      bytes[index] = (byte) index;
      expected.append(String.format(Locale.ROOT, "%02x", index));
    }
    assertEquals(expected.toString(), BackupPolicy.hex(bytes));
    assertEquals("", BackupPolicy.hex(new byte[0]));
  }
}

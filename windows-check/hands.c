// Hands and eyes for check.mjs: presses keys, moves the mouse, and reports what Windows shows.
// One command per line on stdin, one line of answer on stdout.
#define WINVER 0x0A00
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <dwmapi.h>
#include <shellscalingapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// The part of GDI+ needed to save a picture. Its own header only works in C++.
typedef struct { UINT32 version; void *callback; BOOL noThread, noCodecs; } GpStart;
int WINAPI GdiplusStartup(ULONG_PTR *, const GpStart *, void *);
int WINAPI GdipCreateBitmapFromHBITMAP(HBITMAP, HPALETTE, void **);
int WINAPI GdipSaveImageToFile(void *, const WCHAR *, const CLSID *, const void *);
int WINAPI GdipDisposeImage(void *);
static const CLSID JPEG = { 0x557cf401, 0x1a04, 0x11d3, { 0x9a, 0x73, 0x00, 0x00, 0xf8, 0x1e, 0xf3, 0x2e } };

static void key(int vk, int up) {
  INPUT i = { .type = INPUT_KEYBOARD };
  i.ki.wVk = (WORD)vk; i.ki.wScan = (WORD)MapVirtualKeyW(vk, MAPVK_VK_TO_VSC);
  i.ki.dwFlags = (up ? KEYEVENTF_KEYUP : 0) | (vk >= VK_PRIOR && vk <= VK_DOWN ? KEYEVENTF_EXTENDEDKEY : 0);
  SendInput(1, &i, sizeof i);
}
static void mouse(int x, int y, DWORD buttons) {
  INPUT i = { .type = INPUT_MOUSE };
  i.mi.dx = MulDiv(x, 65536, GetSystemMetrics(SM_CXSCREEN)) + 1; i.mi.dy = MulDiv(y, 65536, GetSystemMetrics(SM_CYSCREEN)) + 1;
  i.mi.dwFlags = buttons ? buttons : MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE;
  SendInput(1, &i, sizeof i);
}
static HBITMAP grab(int x, int y, int w, int h) {
  HDC screen = GetDC(NULL), memory = CreateCompatibleDC(screen); HBITMAP b = CreateCompatibleBitmap(screen, w, h);
  HGDIOBJ old = SelectObject(memory, b); BitBlt(memory, 0, 0, w, h, screen, x, y, SRCCOPY | CAPTUREBLT);
  SelectObject(memory, old); DeleteDC(memory); ReleaseDC(NULL, screen); return b;
}
static int near_(int a, int b) { return abs(a - b) <= 8; }
/** Share of an area that has a colour, or nearly. */
static double fill(int x, int y, int w, int h, int red, int green, int blue) {
  if (w <= 0 || h <= 0) return 0;
  HBITMAP b = grab(x, y, w, h); BITMAPINFO info = { .bmiHeader = { sizeof(BITMAPINFOHEADER), w, -h, 1, 32, BI_RGB } };
  unsigned char *p = malloc((size_t)w * h * 4); HDC dc = GetDC(NULL); GetDIBits(dc, b, 0, h, p, &info, DIB_RGB_COLORS); ReleaseDC(NULL, dc);
  int n = 0; for (int i = 0; i < w * h; i++) n += near_(p[i * 4 + 2], red) && near_(p[i * 4 + 1], green) && near_(p[i * 4], blue);
  free(p); DeleteObject(b); return (double)n / (w * h);
}
static void title(HWND w, char *out, int n) { WCHAR t[200] = L""; GetWindowTextW(w, t, 200); if (!WideCharToMultiByte(CP_UTF8, 0, t, -1, out, n, NULL, NULL)) *out = 0; }
static BOOL CALLBACK list(HWND w, LPARAM l) {
  (void)l; BOOL cloaked = FALSE; DwmGetWindowAttribute(w, DWMWA_CLOAKED, &cloaked, sizeof cloaked);
  if (!IsWindowVisible(w) || cloaked) return TRUE;
  char t[600]; title(w, t, sizeof t); if (!*t) return TRUE;
  RECT r; GetWindowRect(w, &r); LONG ex = GetWindowLongW(w, GWL_EXSTYLE);
  printf("%s|%d,%d,%d,%d%s%s\t", t, (int)r.left, (int)r.top, (int)(r.right - r.left), (int)(r.bottom - r.top), ex & WS_EX_TOPMOST ? "|topmost" : "", ex & WS_EX_TRANSPARENT ? "|click-through" : "");
  return TRUE;
}
int main(void) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  ULONG_PTR token; GpStart start = { 1, NULL, FALSE, FALSE }; GdiplusStartup(&token, &start, NULL);
  char line[2000], word[20], rest[1900];
  while (fgets(line, sizeof line, stdin)) {
    line[strcspn(line, "\r\n")] = 0; *word = *rest = 0; sscanf(line, "%19s %1899[^\n]", word, rest);
    int a = 0, b = 0, c = 0, d = 0, red = 0x18, green = 0x18, blue = 0x1b; sscanf(rest, "%d %d %d %d %d %d %d", &a, &b, &c, &d, &red, &green, &blue); // the usual colour is the card's and the table's
    if (!strcmp(word, "down")) key(a, 0);
    else if (!strcmp(word, "up")) key(a, 1);
    else if (!strcmp(word, "move")) mouse(a, b, 0);
    else if (!strcmp(word, "click")) { mouse(0, 0, MOUSEEVENTF_LEFTDOWN); Sleep(40); mouse(0, 0, MOUSEEVENTF_LEFTUP); }
    else if (!strcmp(word, "front")) { char t[600]; title(GetForegroundWindow(), t, sizeof t); printf("%s", t); }
    else if (!strcmp(word, "windows")) EnumWindows(list, 0); // topmost first
    else if (!strcmp(word, "fill")) printf("%.3f", fill(a, b, c, d, red, green, blue));
    else if (!strcmp(word, "size")) {
      if (a) { DEVMODEW m = { .dmSize = sizeof m }; m.dmPelsWidth = a; m.dmPelsHeight = b; m.dmFields = DM_PELSWIDTH | DM_PELSHEIGHT; ChangeDisplaySettingsW(&m, 0); Sleep(500); }
      printf("%d %d", GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN));
    } else if (!strcmp(word, "scale")) { // steps above the usual scaling: 0 is 100%, 2 is 150% on this screen
      // Not documented, but the only way to change it without signing out.
      SystemParametersInfoW(0x009F, (UINT)a, NULL, SPIF_UPDATEINIFILE); Sleep(2000);
      UINT x = 96, y; GetDpiForMonitor(MonitorFromPoint((POINT){ 0, 0 }, MONITOR_DEFAULTTOPRIMARY), MDT_EFFECTIVE_DPI, &x, &y); printf("%u", x);
    } else if (!strcmp(word, "copy")) {
      int n = MultiByteToWideChar(CP_UTF8, 0, rest, -1, NULL, 0); HGLOBAL h = GlobalAlloc(GMEM_MOVEABLE, n * sizeof(WCHAR));
      MultiByteToWideChar(CP_UTF8, 0, rest, -1, GlobalLock(h), n); GlobalUnlock(h);
      if (OpenClipboard(NULL)) { EmptyClipboard(); SetClipboardData(CF_UNICODETEXT, h); CloseClipboard(); }
    } else if (!strcmp(word, "paste")) {
      char t[1500] = ""; if (OpenClipboard(NULL)) { HANDLE h = GetClipboardData(CF_UNICODETEXT); if (h) { WideCharToMultiByte(CP_UTF8, 0, GlobalLock(h), -1, t, sizeof t, NULL, NULL); GlobalUnlock(h); } CloseClipboard(); }
      for (char *p = t; *p; p++) { if (*p == '\r' || *p == '\n') *p = ' '; }
      printf("%s", t);
    } else if (!strcmp(word, "shot")) { // half size, small enough to print into a log
      int w = GetSystemMetrics(SM_CXSCREEN), h = GetSystemMetrics(SM_CYSCREEN); WCHAR path[600]; MultiByteToWideChar(CP_UTF8, 0, rest, -1, path, 600); void *image = NULL;
      HBITMAP full = grab(0, 0, w, h); HDC screen = GetDC(NULL), from = CreateCompatibleDC(screen), to = CreateCompatibleDC(screen); HBITMAP half = CreateCompatibleBitmap(screen, w / 2, h / 2);
      HGDIOBJ a1 = SelectObject(from, full), b1 = SelectObject(to, half); SetStretchBltMode(to, HALFTONE); StretchBlt(to, 0, 0, w / 2, h / 2, from, 0, 0, w, h, SRCCOPY);
      SelectObject(from, a1); SelectObject(to, b1); DeleteDC(from); DeleteDC(to); ReleaseDC(NULL, screen);
      if (!GdipCreateBitmapFromHBITMAP(half, NULL, &image)) { printf("%d", GdipSaveImageToFile(image, path, &JPEG, NULL)); GdipDisposeImage(image); }
      DeleteObject(full); DeleteObject(half);
    }
    printf("\n"); fflush(stdout);
  }
  return 0;
}

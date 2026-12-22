// Stand-in for the game on Windows: a borderless window with the game's exact title. Copies the
// text of the "item" under the cursor on Ctrl+C the way a game does (WM_KEYDOWN + GetKeyState),
// and logs every key, click and focus change it receives.
#define WINVER 0x0A00
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <stdarg.h>

static FILE *out;

// The part of GDI+ needed to load a picture. Its own header only works in C++.
typedef struct { UINT32 version; void *callback; BOOL noThread, noCodecs; } GpStart;
int WINAPI GdiplusStartup(ULONG_PTR *, const GpStart *, void *);
int WINAPI GdipLoadImageFromFile(const WCHAR *, void **);
int WINAPI GdipGetImageWidth(void *, UINT *);
int WINAPI GdipGetImageHeight(void *, UINT *);
int WINAPI GdipCreateFromHDC(HDC, void **);
int WINAPI GdipSetInterpolationMode(void *, int);
int WINAPI GdipDrawImageRectI(void *, void *, int, int, int, int);
int WINAPI GdipDeleteGraphics(void *);

// Items with a real screenshot that is shown while the cursor is over them: "x y w h file" per line
// of the list, in the pixels of a window 1080 rows high. The way the game shows a tooltip.
static struct { RECT area; HBITMAP picture; } SCENES[20];
static int scenes, scene = -1;
static void load_scenes(const char *list, int cx, int cy, HBRUSH background) {
  FILE *f = fopen(list, "r"); char line[1000]; ULONG_PTR token; GpStart start = { 1, NULL, FALSE, FALSE }; GdiplusStartup(&token, &start, NULL);
  while (f && scenes < 20 && fgets(line, sizeof line, f)) {
    int x, y, w, h, n; if (sscanf(line, "%d %d %d %d %n", &x, &y, &w, &h, &n) < 4) continue; line[strcspn(line, "\r\n")] = 0;
    WCHAR path[600]; MultiByteToWideChar(CP_UTF8, 0, line + n, -1, path, 600); void *image = NULL, *graphics = NULL; UINT iw = 0, ih = 0;
    if (GdipLoadImageFromFile(path, &image)) { fprintf(out, "no picture %s\n", line + n); continue; }
    GdipGetImageWidth(image, &iw); GdipGetImageHeight(image, &ih);
    HDC screen = GetDC(NULL), dc = CreateCompatibleDC(screen); HBITMAP b = CreateCompatibleBitmap(screen, cx, cy); HGDIOBJ old = SelectObject(dc, b); RECT all = { 0, 0, cx, cy }; FillRect(dc, &all, background);
    GdipCreateFromHDC(dc, &graphics); GdipSetInterpolationMode(graphics, 7); GdipDrawImageRectI(graphics, image, 0, 0, MulDiv(iw, cy, 1080), MulDiv(ih, cy, 1080)); GdipDeleteGraphics(graphics); SelectObject(dc, old); DeleteDC(dc); ReleaseDC(NULL, screen); // a bitmap can only be in use in one place
    SCENES[scenes].area = (RECT){ MulDiv(x, cy, 1080), MulDiv(y, cy, 1080), MulDiv(x + w, cy, 1080), MulDiv(y + h, cy, 1080) }; SCENES[scenes++].picture = b;
  }
  if (f) fclose(f);
}
static int scene_at(HWND w) { POINT p; GetCursorPos(&p); ScreenToClient(w, &p); for (int i = 0; i < scenes; i++) if (PtInRect(&SCENES[i].area, p)) return i; return -1; }
static const char *ITEMS[] = {
  "Item Class: Stackable Currency\r\nRarity: Currency\r\nPerfect Chaos Orb\r\n--------\r\nStack Size: 7/20\r\n--------\r\nx\r\n",
  "Item Class: Stackable Currency\r\nRarity: Currency\r\nDivine Orb\r\n--------\r\nStack Size: 3/10\r\n--------\r\nx\r\n",
  "Item Class: Belts\r\nRarity: Unique\r\nMageblood\r\nUtility Belt\r\n--------\r\nRequires: Level 55\r\n",
};
static const char *LABELS[] = { "Perfect Chaos Orb", "Divine Orb", "Mageblood" };
static void say(const char *f, ...) { va_list a; va_start(a, f); vfprintf(out, f, a); va_end(a); fputc('\n', out); fflush(out); }
static int hovered(HWND w) { POINT p; GetCursorPos(&p); ScreenToClient(w, &p); if (p.y < 200 || p.y > 280) return -1; int i = (p.x - 40) / 100; return p.x >= 40 && i < 3 ? i : -1; }

static void copy(HWND w, const char *text) {
  if (!OpenClipboard(w)) { say("clipboard busy"); return; }
  EmptyClipboard();
  int n = MultiByteToWideChar(CP_UTF8, 0, text, -1, NULL, 0);
  HGLOBAL h = GlobalAlloc(GMEM_MOVEABLE, n * 2);
  MultiByteToWideChar(CP_UTF8, 0, text, -1, GlobalLock(h), n); GlobalUnlock(h);
  SetClipboardData(CF_UNICODETEXT, h); CloseClipboard();
}
static LRESULT CALLBACK proc(HWND w, UINT m, WPARAM wp, LPARAM lp) {
  switch (m) {
    case WM_KEYDOWN: case WM_SYSKEYDOWN: {
      int ctrl = GetKeyState(VK_CONTROL) < 0;
      say("down %02X%s%s", (int)wp, ctrl ? " ctrl" : "", GetKeyState(VK_MENU) < 0 ? " alt" : "");
      if (wp == 'C' && ctrl) { int i = hovered(w); if (i >= 0) copy(w, ITEMS[i]); }
      return 0; }
    case WM_KEYUP: case WM_SYSKEYUP: say("up %02X", (int)wp); return 0;
    case WM_LBUTTONDOWN: say("click %d,%d", (short)LOWORD(lp), (short)HIWORD(lp)); return 0;
    case WM_SETFOCUS: say("focus"); return 0;
    case WM_KILLFOCUS: say("blur"); return 0;
    // The game looks where the cursor is on every frame.
    case WM_TIMER: { int now = scene_at(w); if (now != scene) { scene = now; InvalidateRect(w, NULL, now < 0); } return 0; }
    case WM_PAINT: { PAINTSTRUCT ps; HDC dc = BeginPaint(w, &ps);
      if (scene >= 0) { HDC from = CreateCompatibleDC(dc); HGDIOBJ old = SelectObject(from, SCENES[scene].picture); RECT r; GetClientRect(w, &r); BitBlt(dc, 0, 0, r.right, r.bottom, from, 0, 0, SRCCOPY); SelectObject(from, old); DeleteDC(from); EndPaint(w, &ps); return 0; }
      SetBkMode(dc, TRANSPARENT); SetTextColor(dc, RGB(220, 190, 130));
      for (int i = 0; i < 3; i++) { RECT r = { 40 + i * 100, 200, 136 + i * 100, 280 }; FrameRect(dc, &r, GetStockObject(GRAY_BRUSH)); DrawTextA(dc, LABELS[i], -1, &r, DT_CENTER | DT_WORDBREAK); }
      TextOutA(dc, 40, 160, "Stash (stand-in for the game, Windows build)", 44); EndPaint(w, &ps); return 0; }
    case WM_DESTROY: PostQuitMessage(0); return 0;
  }
  return DefWindowProcW(w, m, wp, lp);
}
int WINAPI WinMain(HINSTANCE h, HINSTANCE p, LPSTR cmd, int show) {
  // Arguments, separated by |: log file, window title, x,y,w,h (framed window; borderless if empty), list of pictures
  cmd = __argc > 1 ? __argv[1] : "";
  char *title = strchr(cmd, '|'), *area = NULL, *list = NULL; if (title) { *title++ = 0; area = strchr(title, '|'); if (area) { *area++ = 0; list = strchr(area, '|'); if (list) *list++ = 0; if (!*area) area = NULL; } }
  out = fopen(*cmd ? cmd : "game.log", "w");
  // Like the real game, handles display scaling itself.
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  int x = 0, y = 0, cx = GetSystemMetrics(SM_CXSCREEN), cy = GetSystemMetrics(SM_CYSCREEN); if (area) sscanf(area, "%d,%d,%d,%d", &x, &y, &cx, &cy);
  wchar_t name[200] = L"Path of Exile 2"; if (title && *title) MultiByteToWideChar(CP_UTF8, 0, title, -1, name, 200);
  HBRUSH background = CreateSolidBrush(RGB(40, 70, 110)); if (list) load_scenes(list, cx, cy, background);
  WNDCLASSW c = { .lpfnWndProc = proc, .hInstance = h, .lpszClassName = L"FakeGame", .hbrBackground = background, .hCursor = LoadCursor(NULL, IDC_ARROW) };
  RegisterClassW(&c);
  HWND w = CreateWindowExW(0, L"FakeGame", name, (area ? WS_OVERLAPPEDWINDOW : WS_POPUP) | WS_VISIBLE, x, y, cx, cy, NULL, NULL, h, NULL);
  // Started by a script, Windows may open this behind other windows. A framed one stands in for another program and stays on top.
  SetWindowPos(w, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  if (!area) SetWindowPos(w, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  SetForegroundWindow(w); SetTimer(w, 1, 16, NULL);
  RECT r; POINT o = { 0, 0 }; GetClientRect(w, &r); ClientToScreen(w, &o); say("client %d,%d,%d,%d", (int)o.x, (int)o.y, (int)r.right, (int)r.bottom);
  MSG m; while (GetMessageW(&m, NULL, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageW(&m); }
  return 0;
}

#ifndef OUI_H_
#define OUI_H_

#include "doomtype.h"
#include "p_mobj.h"
#include "r_defs.h"

#define OUI_SPECIAL 200

enum { OUI_USE = 1, OUI_SHOOT, OUI_ENTER, OUI_KILL, OUI_LEVEL };

byte *OUI_Column(int tex, int col);
boolean OUI_Line(line_t *line, int kind);
void OUI_Killed(mobj_t *mo);
void OUI_Ticker(void);

#endif

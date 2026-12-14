// OpenUI hooks for the DOOM engine: the page drives the level through these
// exports, and the level reports shots, switches and footsteps back.
#include <emscripten.h>
#include <stdlib.h>
#include <string.h>

#include "doomdef.h"
#include "doomstat.h"
#include "g_game.h"
#include "info.h"
#include "p_local.h"
#include "p_spec.h"
#include "r_data.h"
#include "r_state.h"
#include "s_sound.h"
#include "sounds.h"
#include "z_zone.h"

#include "oui.h"

#define OUI_W 256
#define OUI_H 128

extern int numtextures;

static byte **texdata;
static int texcount;
static char message[160];
static int lasttag = -1;
static int lastlevel = -2;

#define MOVERS 128

typedef struct
{
    sector_t *sector;
    int ceiling;
    fixed_t dest;
    fixed_t speed;
} mover_t;

static mover_t movers[MOVERS];

static void Movers(void)
{
    int k;

    for (k = 0; k < MOVERS; k++)
    {
        mover_t *m = &movers[k];
        fixed_t *h, d;

        if (!m->sector)
            continue;
        h = m->ceiling ? &m->sector->ceilingheight : &m->sector->floorheight;
        d = m->dest - *h;
        if (!m->speed || abs(d) <= m->speed)
        {
            *h = m->dest;
            if (m->speed)
                S_StartSound(&m->sector->soundorg, sfx_pstop);
            P_ChangeSector(m->sector, false);
            m->sector = NULL;
            continue;
        }
        *h += d > 0 ? m->speed : -m->speed;
        P_ChangeSector(m->sector, false);
        if (!(leveltime & 7))
            S_StartSound(&m->sector->soundorg, sfx_stnmov);
    }
}

static void Event(int kind, int id)
{
    EM_ASM({ if (Module.ouiEvent) Module.ouiEvent($0, $1); }, kind, id);
}

byte *OUI_Column(int tex, int col)
{
    if (tex >= texcount || !texdata[tex])
        return NULL;
    return texdata[tex] + (col & (OUI_W - 1)) * OUI_H;
}

boolean OUI_Line(line_t *line, int kind)
{
    if (line->special != OUI_SPECIAL)
        return false;
    Event(kind, line->tag);
    return true;
}

void OUI_Killed(mobj_t *mo)
{
    if (mo->oui_id)
        Event(OUI_KILL, mo->oui_id);
}

void OUI_Ticker(void)
{
    player_t *p = &players[consoleplayer];
    mobj_t *mo = p->mo;

    if (gameepisode != 1 || gamemap != 1)
    {
        // The hall is E1M1; every other map belongs to Freedoom, so go back.
        G_DeferedInitNew(gameskill, 1, 1);
        return;
    }
    if (lastlevel != leveltime - 1)
    {
        // A new level: the old sectors are gone.
        memset(movers, 0, sizeof(movers));
        lasttag = -1;
        Event(OUI_LEVEL, 0);
    }
    lastlevel = leveltime;
    Movers();
    if (mo)
    {
        // The player is here to read an answer, not to die or run dry.
        p->cheats |= CF_GODMODE;
        p->ammo[am_clip] = p->maxammo[am_clip];
        p->weaponowned[wp_shotgun] = p->weaponowned[wp_chaingun] = true;
        p->ammo[am_shell] = p->maxammo[am_shell];

        int tag = mo->subsector->sector->tag;
        if (tag != lasttag && mo->z <= mo->floorz)
        {
            lasttag = tag;
            Event(OUI_ENTER, tag);
        }
    }
    EM_ASM({ if (Module.ouiTick) Module.ouiTick(); });
}

// Column-major 256x128 palette buffer the page paints into.
EMSCRIPTEN_KEEPALIVE byte *oui_tex(const char *name)
{
    int t = R_CheckTextureNumForName((char *) name);

    if (t < 0)
        return NULL;
    if (!texdata)
    {
        texcount = numtextures;
        texdata = calloc(texcount, sizeof(*texdata));
    }
    if (!texdata[t])
        texdata[t] = calloc(OUI_W, OUI_H);
    return texdata[t];
}

// Floors and ceilings glide to the height the page asks for.
EMSCRIPTEN_KEEPALIVE void oui_move(int tag, int ceiling, int height, int speed)
{
    int i, k;

    for (i = 0; i < numsectors; i++)
    {
        sector_t *s = &sectors[i];
        mover_t *m = NULL;

        if (s->tag != tag)
            continue;
        for (k = 0; k < MOVERS; k++)
            if (movers[k].sector == s && movers[k].ceiling == ceiling)
                m = &movers[k];
        for (k = 0; !m && k < MOVERS; k++)
            if (!movers[k].sector)
                m = &movers[k];
        if (!m)
            return;
        m->sector = s;
        m->ceiling = ceiling;
        m->dest = height << FRACBITS;
        m->speed = speed * FRACUNIT / 4;
    }
}

EMSCRIPTEN_KEEPALIVE void oui_light(int tag, int level)
{
    int i;

    for (i = 0; i < numsectors; i++)
        if (sectors[i].tag == tag)
            sectors[i].lightlevel = level;
}

EMSCRIPTEN_KEEPALIVE void oui_flat(int tag, const char *name)
{
    int i;

    for (i = 0; i < numsectors; i++)
        if (sectors[i].tag == tag)
            sectors[i].floorpic = R_FlatNumForName((char *) name);
}

EMSCRIPTEN_KEEPALIVE int oui_spawn(int doomednum, int x, int y, int angle, int id)
{
    int i;
    mobj_t *mo;

    for (i = 0; i < NUMMOBJTYPES; i++)
        if (mobjinfo[i].doomednum == doomednum)
            break;
    if (i == NUMMOBJTYPES || gamestate != GS_LEVEL)
        return 0;
    mo = P_SpawnMobj(x << FRACBITS, y << FRACBITS, ONFLOORZ, i);
    mo->angle = ANG45 * (angle / 45);
    mo->oui_id = id;
    // One bullet is one click: barrels and guards are buttons, not fights.
    mo->health = 1;
    S_StartSound(P_SpawnMobj(mo->x, mo->y, mo->z, MT_TFOG), sfx_telept);
    return 1;
}

EMSCRIPTEN_KEEPALIVE void oui_remove(int id)
{
    thinker_t *th, *next;

    for (th = thinkercap.next; th != &thinkercap; th = next)
    {
        next = th->next;
        if (th->function.acp1 == (actionf_p1) P_MobjThinker && ((mobj_t *) th)->oui_id == id)
            P_RemoveMobj((mobj_t *) th);
    }
}

EMSCRIPTEN_KEEPALIVE void oui_message(const char *text)
{
    strncpy(message, text, sizeof(message) - 1);
    players[consoleplayer].message = message;
}

EMSCRIPTEN_KEEPALIVE void oui_sound(int sfx)
{
    S_StartSound(NULL, sfx);
}

EMSCRIPTEN_KEEPALIVE void oui_warp(int x, int y, int angle)
{
    mobj_t *mo = players[consoleplayer].mo;

    if (!mo)
        return;
    P_TeleportMove(mo, x << FRACBITS, y << FRACBITS);
    mo->z = mo->floorz;
    mo->angle = (angle_t) ((double) angle / 360.0 * 4294967296.0);
    mo->momx = mo->momy = mo->momz = 0;
    players[consoleplayer].viewz = mo->z + players[consoleplayer].viewheight;
}

// x, y, angle (degrees), health of the player, for the page.
EMSCRIPTEN_KEEPALIVE int oui_player(int what)
{
    mobj_t *mo = players[consoleplayer].mo;

    if (!mo || gamestate != GS_LEVEL)
        return -1;
    switch (what)
    {
      case 0: return mo->x >> FRACBITS;
      case 1: return mo->y >> FRACBITS;
      case 2: return (int) ((double) mo->angle * 360.0 / 4294967296.0);
      default: return players[consoleplayer].health;
    }
}

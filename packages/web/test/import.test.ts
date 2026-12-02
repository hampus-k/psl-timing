import { describe, expect, it } from 'vitest';
import { parseCsv, rowsToRacers } from '../src/lib/import.js';

describe('Import av startlista', () => {
  it('läser svensk Excel-CSV med semikolon och rubriker', () => {
    const csv = '﻿Startnr;Förnamn;Efternamn;Klubb\r\n2;Oskar;Berg;Sundsvalls SLK\r\n1;Erik;Lundqvist;"Åre SLK"\r\n';
    const r = rowsToRacers(parseCsv(csv));
    expect(r.warnings).toEqual([]);
    expect(r.racers).toEqual([
      { id: 'b1', bib: 1, firstName: 'Erik', lastName: 'Lundqvist', club: 'Åre SLK' },
      { id: 'b2', bib: 2, firstName: 'Oskar', lastName: 'Berg', club: 'Sundsvalls SLK' },
    ]);
  });

  it('delar ett namnfält och varnar för dubbletter och tomma startnummer', () => {
    const csv = 'Nr,Namn,Klubb\n1,"Lundqvist, Erik",Åre\n1,Anna Ek,Mora\nx,Per,Falun\n3,Karl Johan Ek,Mora\n';
    const r = rowsToRacers(parseCsv(csv));
    expect(r.racers.map(x => [x.bib, x.firstName, x.lastName])).toEqual([[1, 'Erik', 'Lundqvist'], [3, 'Karl Johan', 'Ek']]);
    expect(r.warnings).toHaveLength(2);
  });

  it('klarar fil utan rubrikrad', () => {
    const r = rowsToRacers([[5, 'Ek Anna', 'Mora'], [6, 'Berg Per', 'Falun']], 'last-first');
    expect(r.racers[0]).toMatchObject({ bib: 5, lastName: 'Ek', firstName: 'Anna', club: 'Mora' });
    expect(r.warnings[0]).toMatch(/rubrikrad/);
  });
});

// OpenPE contributors 2026 | CERN-OHL-S-2.0 | maixu_mx126_5.0_03p.wrl fit model | See NOTICE.txt
SetFactory("OpenCASCADE");
Point(1) = {-2.999994,-3.800094,0};
Point(2) = {12.500102,-3.800094,0};
Point(3) = {12.500102,3.999992,0};
Point(4) = {-2.999994,3.999992,0};
edges[] = {};
e = newl; Line(e) = {1,2}; edges[] += {e};
e = newl; Line(e) = {2,3}; edges[] += {e};
e = newl; Line(e) = {3,4}; edges[] += {e};
e = newl; Line(e) = {4,1}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,9.99998} { Surface{s}; }
Point(9) = {-1.599946,-1.599946,9.990074};
Point(10) = {1.599946,-1.599946,9.990074};
Point(11) = {1.599946,1.599946,9.990074};
Point(12) = {-1.599946,1.599946,9.990074};
edges[] = {};
e = newl; Line(e) = {9,10}; edges[] += {e};
e = newl; Line(e) = {10,11}; edges[] += {e};
e = newl; Line(e) = {11,12}; edges[] += {e};
e = newl; Line(e) = {12,9}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,0.259842} { Surface{s}; }
Point(17) = {-1.299972,-0.249936,10.249916};
Point(18) = {1.299972,-0.249936,10.249916};
Point(19) = {1.299972,0.249936,10.249916};
Point(20) = {-1.299972,0.249936,10.249916};
edges[] = {};
e = newl; Line(e) = {17,18}; edges[] += {e};
e = newl; Line(e) = {18,19}; edges[] += {e};
e = newl; Line(e) = {19,20}; edges[] += {e};
e = newl; Line(e) = {20,17}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,0.01016} { Surface{s}; }
Point(25) = {-1.599946,-3.81,1.599946};
Point(26) = {1.599946,-3.81,1.599946};
Point(27) = {1.599946,-3.199892,1.599946};
Point(28) = {-1.599946,-3.199892,1.599946};
edges[] = {};
e = newl; Line(e) = {25,26}; edges[] += {e};
e = newl; Line(e) = {26,27}; edges[] += {e};
e = newl; Line(e) = {27,28}; edges[] += {e};
e = newl; Line(e) = {28,25}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,3.400044} { Surface{s}; }
Point(33) = {3.400044,-1.599946,9.990074};
Point(34) = {6.599936,-1.599946,9.990074};
Point(35) = {6.599936,1.599946,9.990074};
Point(36) = {3.400044,1.599946,9.990074};
edges[] = {};
e = newl; Line(e) = {33,34}; edges[] += {e};
e = newl; Line(e) = {34,35}; edges[] += {e};
e = newl; Line(e) = {35,36}; edges[] += {e};
e = newl; Line(e) = {36,33}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,0.259842} { Surface{s}; }
Point(41) = {3.700018,-0.249936,10.249916};
Point(42) = {6.299962,-0.249936,10.249916};
Point(43) = {6.299962,0.249936,10.249916};
Point(44) = {3.700018,0.249936,10.249916};
edges[] = {};
e = newl; Line(e) = {41,42}; edges[] += {e};
e = newl; Line(e) = {42,43}; edges[] += {e};
e = newl; Line(e) = {43,44}; edges[] += {e};
e = newl; Line(e) = {44,41}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,0.01016} { Surface{s}; }
Point(49) = {3.400044,-3.81,1.599946};
Point(50) = {6.599936,-3.81,1.599946};
Point(51) = {6.599936,-3.199892,1.599946};
Point(52) = {3.400044,-3.199892,1.599946};
edges[] = {};
e = newl; Line(e) = {49,50}; edges[] += {e};
e = newl; Line(e) = {50,51}; edges[] += {e};
e = newl; Line(e) = {51,52}; edges[] += {e};
e = newl; Line(e) = {52,49}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,3.400044} { Surface{s}; }
Point(57) = {8.400034,-1.599946,9.990074};
Point(58) = {11.599926,-1.599946,9.990074};
Point(59) = {11.599926,1.599946,9.990074};
Point(60) = {8.400034,1.599946,9.990074};
edges[] = {};
e = newl; Line(e) = {57,58}; edges[] += {e};
e = newl; Line(e) = {58,59}; edges[] += {e};
e = newl; Line(e) = {59,60}; edges[] += {e};
e = newl; Line(e) = {60,57}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,0.259842} { Surface{s}; }
Point(65) = {8.700008,-0.249936,10.249916};
Point(66) = {11.299952,-0.249936,10.249916};
Point(67) = {11.299952,0.249936,10.249916};
Point(68) = {8.700008,0.249936,10.249916};
edges[] = {};
e = newl; Line(e) = {65,66}; edges[] += {e};
e = newl; Line(e) = {66,67}; edges[] += {e};
e = newl; Line(e) = {67,68}; edges[] += {e};
e = newl; Line(e) = {68,65}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,0.01016} { Surface{s}; }
Point(73) = {8.400034,-3.81,1.599946};
Point(74) = {11.599926,-3.81,1.599946};
Point(75) = {11.599926,-3.199892,1.599946};
Point(76) = {8.400034,-3.199892,1.599946};
edges[] = {};
e = newl; Line(e) = {73,74}; edges[] += {e};
e = newl; Line(e) = {74,75}; edges[] += {e};
e = newl; Line(e) = {75,76}; edges[] += {e};
e = newl; Line(e) = {76,73}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,3.400044} { Surface{s}; }
Save "enclosure.step";

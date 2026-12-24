// OpenPE contributors 2026 | CERN-OHL-S-2.0 | usb_c_hro_type-c-31-m-12.wrl fit model | See NOTICE.txt
SetFactory("OpenCASCADE");
Point(1) = {-4.469892,-3.675126,0};
Point(2) = {4.469892,-3.675126,0};
Point(3) = {4.469892,3.675126,0};
Point(4) = {-4.469892,3.675126,0};
edges[] = {};
e = newl; Line(e) = {1,2}; edges[] += {e};
e = newl; Line(e) = {2,3}; edges[] += {e};
e = newl; Line(e) = {3,4}; edges[] += {e};
e = newl; Line(e) = {4,1}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,3.26009} { Surface{s}; }
Point(9) = {-3.599942,-3.694938,0.54991};
Point(10) = {3.599942,-3.694938,0.54991};
Point(11) = {3.599942,-3.074924,0.54991};
Point(12) = {-3.599942,-3.074924,0.54991};
edges[] = {};
e = newl; Line(e) = {9,10}; edges[] += {e};
e = newl; Line(e) = {10,11}; edges[] += {e};
e = newl; Line(e) = {11,12}; edges[] += {e};
e = newl; Line(e) = {12,9}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,2.160016} { Surface{s}; }
Point(17) = {-2.899918,-3.705098,1.35001};
Point(18) = {2.899918,-3.705098,1.35001};
Point(19) = {2.899918,-3.374898,1.35001};
Point(20) = {-2.899918,-3.374898,1.35001};
edges[] = {};
e = newl; Line(e) = {17,18}; edges[] += {e};
e = newl; Line(e) = {18,19}; edges[] += {e};
e = newl; Line(e) = {19,20}; edges[] += {e};
e = newl; Line(e) = {20,17}; edges[] += {e};
c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};
Extrude {0,0,0.599948} { Surface{s}; }
Save "enclosure.step";
